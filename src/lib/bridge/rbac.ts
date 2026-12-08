import { PERMISSIONS, type AccountType, type InternalRole, type Permission, type TitleStatus } from "./types.ts";

const INTERNAL_PERMISSIONS: Record<InternalRole, readonly Permission[]> = {
  viewer: ["title.read_catalog", "audit.read"],
  qc_reviewer: ["title.read_catalog", "title.qc_review", "asset.sign_download", "audit.read"],
  legal_reviewer: ["title.read_catalog", "title.rights_review", "asset.sign_download", "audit.read"],
  finance: ["title.read_catalog", "finance.read", "finance.record_settlement", "entitlement.read_own", "audit.read"],
  admin: [
    "title.read_catalog", "service.quote_create", "service.order_create", "service.fulfill",
    "title.license", "title.negotiate", "title.deliver", "delivery.read", "delivery.read_finance",
    "asset.sign_download", "finance.read", "finance.record_settlement", "users.invite_internal", "audit.read",
  ],
  super_admin: PERMISSIONS,
};

const ACCOUNT_PERMISSIONS: Record<AccountType, readonly Permission[]> = {
  independent_creator: [
    "title.create", "title.read_own", "title.update_own", "title.advance_upload",
    "service.quote_create", "service.order_create", "asset.sign_upload", "asset.sign_download",
    "entitlement.read_own", "delivery.read", "delivery.read_finance",
  ],
  studio: [
    "title.create", "title.read_own", "title.update_own", "title.advance_upload",
    "service.quote_create", "service.order_create", "asset.sign_upload", "asset.sign_download",
    "entitlement.read_own", "delivery.read", "delivery.read_finance",
  ],
  buyer: ["title.read_catalog", "payment.create_order", "entitlement.read_own", "asset.sign_download"],
  investor: ["entitlement.read_own"],
};

export type Actor = {
  userId: string;
  email?: string;
  emailVerified: boolean;
  accountType: AccountType;
  internalRole: InternalRole | null;
  organizationId?: string | null;
  /** Server-derived marker for the exact, verified founder identity. */
  founderIdentityBound?: boolean;
};

const TRANSITION_PERMISSION: Record<string, Permission> = {
  "DRAFT->UPLOADING": "title.advance_upload",
  "UPLOADING->PREPARING": "title.advance_upload",
  "PREPARING->QC_REVIEW": "title.advance_upload",
  "QC_REVIEW->RIGHTS_REVIEW": "title.qc_review",
  "RIGHTS_REVIEW->LICENSING_READY": "title.rights_review",
  "LIVE_FOR_BUYERS->IN_NEGOTIATION": "title.negotiate",
  "LICENSED->DELIVERED": "title.deliver",
};

export function permissionForTransition(from: TitleStatus, to: TitleStatus): Permission | null {
  return TRANSITION_PERMISSION[`${from}->${to}`] ?? null;
}

/**
 * Founder privilege is bound to the exact existing Bridge profile ID and its
 * verified canonical email. The role remains a separate internal grant; this
 * predicate is never an automatic account-type promotion.
 */
export const FOUNDER_SUPER_ADMIN_EMAIL = "abijithasokan@crayonspictures.com";
export const EXISTING_SUPER_ADMIN_EMAIL = "picturecrayons@gmail.com";

export function isFounderSuperAdminIdentity(input: { userId: string; email: string; emailVerified: boolean }): boolean {
  const configuredId = process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID?.trim();
  return Boolean(configuredId && input.userId === configuredId && input.emailVerified &&
    input.email.trim().toLowerCase() === FOUNDER_SUPER_ADMIN_EMAIL);
}

export function isExistingSuperAdminIdentity(input: { userId: string; email: string; emailVerified: boolean }): boolean {
  const configuredId = process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID?.trim();
  return Boolean(configuredId && input.userId === configuredId && input.emailVerified &&
    input.email.trim().toLowerCase() === EXISTING_SUPER_ADMIN_EMAIL);
}

export function isValidInternalRoleAssignment(
  accountType: AccountType,
  internalRole: InternalRole | null,
  privilegedIdentity = false,
): boolean {
  if (internalRole !== "super_admin") return true;
  return (accountType === "studio" || accountType === "independent_creator") && privilegedIdentity;
}

export type FounderAwareActor = Actor & { email?: string };

export function isFounderDualCapabilityActor(actor: FounderAwareActor): boolean {
  // This predicate is also used by client-side navigation. Never read process.env
  // here; the marker is computed server-side from the exact configured user ID,
  // verified email and stored Super Admin grant when the Bridge session is loaded.
  return actor.internalRole === "super_admin" &&
    actor.accountType === "studio" &&
    actor.founderIdentityBound === true;
}

export function canAccessStudioWorkspace(actor: FounderAwareActor): boolean {
  if (!actor.emailVerified || actor.accountType !== "studio") return false;
  return !actor.internalRole || isFounderDualCapabilityActor(actor);
}

export function permissionsFor(actor: FounderAwareActor): Set<Permission> {
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  if (isFounderDualCapabilityActor(actor)) {
    return new Set<Permission>([...(staff ?? []), ...ACCOUNT_PERMISSIONS.studio]);
  }
  if (staff) {
    // Studio Super Admins retain internal powers, not owner powers, unless founder-bound.
    if (actor.accountType === "studio" && actor.internalRole === "super_admin") {
      const ownerOnly = new Set<Permission>(["title.create", "title.read_own", "title.update_own", "title.advance_upload", "asset.sign_upload"]);
      return new Set<Permission>(staff.filter((permission) => !ownerOnly.has(permission)));
    }
    return new Set<Permission>(staff);
  }
  return new Set<Permission>(ACCOUNT_PERMISSIONS[actor.accountType] ?? []);
}

export function canAccessDashboard(actor: Actor): boolean {
  return actor.emailVerified && actor.internalRole === "super_admin";
}

export function canAccessAdminWorkstations(actor: Actor): boolean {
  return actor.emailVerified &&
    (actor.internalRole === "admin" || actor.internalRole === "super_admin") &&
    hasPermission(actor, "title.read_catalog");
}

export function canReadLegalReviewData(actor: Actor): boolean {
  return canAccessAdminWorkstations(actor) || hasPermission(actor, "title.rights_review");
}

export function canReadQcReviewData(actor: Actor): boolean {
  return canAccessAdminWorkstations(actor) || hasPermission(actor, "title.qc_review");
}

export function canAccessTitleWorkspace(actor: Actor): boolean {
  if (!actor.emailVerified) return false;
  if (actor.internalRole) return hasPermission(actor, "title.read_catalog");
  return (actor.accountType === "independent_creator" || actor.accountType === "studio") &&
    hasPermission(actor, "title.read_own");
}

function sharesStudioOrganization(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
): boolean {
  const founderDualCapability = isFounderDualCapabilityActor(actor as FounderAwareActor);
  return Boolean((!actor.internalRole || founderDualCapability) && actor.accountType === "studio" &&
    title.ownerAccountType === "studio" && actor.organizationId &&
    title.ownerOrganizationId && actor.organizationId === title.ownerOrganizationId);
}

const ROLE_GRANTS: Record<InternalRole, readonly InternalRole[]> = {
  viewer: [],
  qc_reviewer: [],
  legal_reviewer: [],
  finance: [],
  admin: ["viewer", "qc_reviewer", "legal_reviewer", "finance", "admin"],
  super_admin: ["viewer", "qc_reviewer", "legal_reviewer", "finance", "admin", "super_admin"],
};

export function canGrantInternalRole(actor: Actor, role: InternalRole): boolean {
  return actor.emailVerified && Boolean(actor.internalRole) &&
    ROLE_GRANTS[actor.internalRole!].includes(role);
}

export function hasAccountPermission(actor: Actor, permission: Permission): boolean {
  return actor.emailVerified && !actor.internalRole &&
    ACCOUNT_PERMISSIONS[actor.accountType].includes(permission);
}

export function hasStaffPermission(actor: Actor, permission: Permission): boolean {
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  return actor.emailVerified && Boolean(staff) && staff!.includes(permission);
}

export function hasPermission(actor: Actor, permission: Permission): boolean {
  return actor.emailVerified && permissionsFor(actor as FounderAwareActor).has(permission);
}

export function assertPermission(actor: Actor, permission: Permission): void {
  if (!actor.emailVerified) throw new Error("Email verification required");
  if (!hasPermission(actor, permission)) throw new Error("Forbidden");
}

export function canReadTitle(
  actor: Actor,
  title: { ownerUserId: string; status: TitleStatus; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
): boolean {
  if (!actor.emailVerified) return false;
  const founder = isFounderDualCapabilityActor(actor as FounderAwareActor);
  if ((title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
      (!actor.internalRole || founder)) return hasPermission(actor, "title.read_own");
  if (actor.internalRole) return hasPermission(actor, "title.read_catalog");
  if (actor.accountType === "buyer") {
    return ["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status) &&
      hasPermission(actor, "title.read_catalog");
  }
  return false;
}

export function canMutateTitle(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
  ownerPermission: Permission,
  staffPermission: Permission,
): boolean {
  if (!actor.emailVerified) return false;
  const founder = isFounderDualCapabilityActor(actor as FounderAwareActor);
  if (actor.internalRole && !founder) return hasPermission(actor, staffPermission);
  return (title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
    hasPermission(actor, ownerPermission);
}

/** Block reviewer actions whenever the actor owns the title or belongs to its owning Studio. */
export function hasTitleConflictOfInterest(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
): boolean {
  if (title.ownerUserId === actor.userId) return true;
  return actor.accountType === "studio" &&
    title.ownerAccountType === "studio" &&
    Boolean(actor.organizationId && title.ownerOrganizationId &&
      actor.organizationId === title.ownerOrganizationId);
}

export function canOperateOnTitle(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
  ownerPermission: Permission,
  staffPermission: Permission | null = null,
): boolean {
  if (!actor.emailVerified) return false;
  const founder = isFounderDualCapabilityActor(actor as FounderAwareActor);
  if (actor.internalRole && !founder) return staffPermission ? hasPermission(actor, staffPermission) : false;
  return (title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
    hasPermission(actor, ownerPermission);
}

export function workspaceHome(actor: Actor): string {
  if (canAccessDashboard(actor)) return "/dashboard";
  if (actor.internalRole === "qc_reviewer") return "/internal?desk=qc";
  if (actor.internalRole) return "/internal";
  if (actor.accountType === "independent_creator") return "/creator";
  if (actor.accountType === "studio") return "/studio";
  if (actor.accountType === "buyer") return "/buyer";
  if (actor.accountType === "investor") return "/investor";
  return "/";
}

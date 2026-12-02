import { PERMISSIONS, type AccountType, type InternalRole, type Permission, type TitleStatus } from "./types.ts";

const INTERNAL_PERMISSIONS: Record<InternalRole, readonly Permission[]> = {
  viewer: ["title.read_catalog", "audit.read"],
  qc_reviewer: ["title.read_catalog", "title.qc_review", "asset.sign_download", "audit.read"],
  legal_reviewer: [
    "title.read_catalog",
    "title.rights_review",
    "asset.sign_download",
    "audit.read",
  ],
  finance: [
    "title.read_catalog",
    "finance.read",
    "finance.record_settlement",
    "entitlement.read_own",
    "audit.read",
  ],
  admin: [
    "title.read_catalog",
    "service.quote_create",
    "service.order_create",
    "service.fulfill",
    "title.license",
    "title.negotiate",
    "title.deliver",
    "service.quote_create",
    "service.order_create",
    "service.fulfill",
    "delivery.read",
    "delivery.read_finance",
    "asset.sign_download",
    "finance.read",
    "finance.record_settlement",
    "users.invite_internal",
    "audit.read",
  ],
  // Super Admin receives every explicitly registered permission, including future gates.
  // Email verification and server-side audit checks remain mandatory.
  super_admin: PERMISSIONS,
};

const ACCOUNT_PERMISSIONS: Record<AccountType, readonly Permission[]> = {
  independent_creator: [
    "title.create",
    "title.read_own",
    "title.update_own",
    "title.advance_upload",
    "service.quote_create",
    "service.order_create",
    "asset.sign_upload",
    "asset.sign_download",
    "entitlement.read_own",
    "delivery.read",
    "delivery.read_finance",
  ],
  studio: [
    "title.create",
    "title.read_own",
    "title.update_own",
    "title.advance_upload",
    "service.quote_create",
    "service.order_create",
    "asset.sign_upload",
    "asset.sign_download",
    "entitlement.read_own",
    "delivery.read",
    "delivery.read_finance",
  ],
  buyer: [
    "title.read_catalog",
    "payment.create_order",
    "entitlement.read_own",
    "asset.sign_download",
  ],
  investor: [
    "entitlement.read_own",
  ],
  // Legacy Testing-only Auth account type. It receives no account permissions;
  // its access comes only from an explicitly verified internal role.
  platform_admin: [],
};

export type Actor = {
  userId: string;
  email?: string;
  emailVerified: boolean;
  accountType: AccountType;
  internalRole: InternalRole | null;
  /** Server-resolved organization scope for Studio account collaboration. */
  organizationId?: string | null;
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
 * Super Admin is an internal grant, not an account-type default. Block the
 * known invalid Studio/Buyer/Investor combinations while preserving the
 * explicitly bound Studio founder identity with a verified email and server-configured user ID.
 */
/**
 * Founder dual-capability is an explicit, identity-bound exception. Account
 * type remains "studio"; no other Studio/Buyer/Investor identity inherits
 * Super Admin from its account type or organization membership.
 *
 * The canonical Bridge user ID must be supplied from trusted server config.
 * The email match is an additional verified-profile binding, not an authority
 * source on its own.
 */
export const FOUNDER_SUPER_ADMIN_EMAIL = "abijithasokan@crayonspictures.com";

export function isFounderSuperAdminIdentity(input: {
  userId: string;
  email: string;
  emailVerified: boolean;
}): boolean {
  const configuredFounderUserId = process.env.BRIDGE_FOUNDER_SUPER_ADMIN_USER_ID?.trim();
  return Boolean(
    configuredFounderUserId &&
    input.userId === configuredFounderUserId &&
    input.emailVerified &&
    input.email.trim().toLowerCase() === FOUNDER_SUPER_ADMIN_EMAIL
  );
}

export const EXISTING_SUPER_ADMIN_EMAIL = "picturecrayons@gmail.com";

export function isExistingSuperAdminIdentity(input: {
  userId: string;
  email: string;
  emailVerified: boolean;
}): boolean {
  const configuredAdminUserId = process.env.BRIDGE_EXISTING_SUPER_ADMIN_USER_ID?.trim();
  return Boolean(
    configuredAdminUserId &&
    input.userId === configuredAdminUserId &&
    input.emailVerified &&
    input.email.trim().toLowerCase() === EXISTING_SUPER_ADMIN_EMAIL
  );
}

export function isValidInternalRoleAssignment(
  accountType: AccountType | "platform_admin",
  internalRole: InternalRole | null,
  privilegedIdentity = false,
): boolean {
  if (internalRole !== "super_admin") return true;
  // Production stores the existing Super Admin as "studio"; the isolated
  // Testing project historically stores that same exact identity as
  // "platform_admin". Permit either value only for the exact verified,
  // server-ID-bound founder/existing-admin identities. Never infer privilege
  // from account_type alone.
  return (accountType === "studio" || accountType === "platform_admin") && privilegedIdentity;
}

/** Server-side data scopes for sensitive workflow payloads. */
export function canReadLegalReviewData(actor: Actor): boolean {
  // Admin/Super Admin may inspect the internal workstation; only Legal Reviewer
  // and Super Admin receive the dedicated rights-review permission/action.
  return canAccessAdminWorkstations(actor) || hasPermission(actor, "title.rights_review");
}

export function canReadQcReviewData(actor: Actor): boolean {
  // Admin/Super Admin may inspect findings; only QC Reviewer and Super Admin
  // receive the dedicated QC review permission/action.
  return canAccessAdminWorkstations(actor) || hasPermission(actor, "title.qc_review");
}

export type FounderAwareActor = Actor & { email?: string };

export function isFounderDualCapabilityActor(actor: FounderAwareActor): boolean {
  return actor.internalRole === "super_admin" &&
    actor.accountType === "studio" &&
    isFounderSuperAdminIdentity({
      userId: actor.userId,
      email: actor.email ?? "",
      emailVerified: actor.emailVerified,
    });
}

export function permissionsFor(actor: FounderAwareActor): Set<Permission> {
  // Ordinary internal staff identities are governed only by their explicit
  // staff role. The identity-bound founder dual-capability identity is the
  // sole exception: retain Studio permissions while adding Super Admin powers.
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  if (isFounderDualCapabilityActor(actor)) {
    return new Set<Permission>([...staff!, ...ACCOUNT_PERMISSIONS.studio]);
  }
  if (staff) return new Set<Permission>(staff);
  return new Set<Permission>(ACCOUNT_PERMISSIONS[actor.accountType] ?? []);
}

export function canAccessDashboard(actor: Actor): boolean {
  return actor.emailVerified && actor.internalRole === "super_admin";
}

/** Broad internal workstation datasets are restricted to verified Admin roles. */
export function canAccessAdminWorkstations(actor: Actor): boolean {
  return actor.emailVerified &&
    (actor.internalRole === "admin" || actor.internalRole === "super_admin") &&
    hasPermission(actor, "title.read_catalog");
}

/** Title workspace is for Creator/Studio accounts and internal staff with catalog-read access. */
export function canAccessTitleWorkspace(actor: Actor): boolean {
  if (!actor.emailVerified) return false;
  if (actor.internalRole) return hasPermission(actor, "title.read_catalog");
  return (
    (actor.accountType === "independent_creator" || actor.accountType === "studio") &&
    hasPermission(actor, "title.read_own")
  );
}

function sharesStudioOrganization(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
): boolean {
  const actorOrg = actor.organizationId;
  const ownerOrg = title.ownerOrganizationId;
  return Boolean(
    !actor.internalRole && // Internal roles do not inherit Studio organization membership.
    actor.accountType === "studio" &&
    title.ownerAccountType === "studio" &&
    actorOrg &&
    ownerOrg &&
    actorOrg === ownerOrg
  );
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
  if (!actor.emailVerified || !actor.internalRole) return false;
  return ROLE_GRANTS[actor.internalRole].includes(role);
}

export function hasAccountPermission(actor: Actor, permission: Permission): boolean {
  return actor.emailVerified && !actor.internalRole && ACCOUNT_PERMISSIONS[actor.accountType].includes(permission);
}

export function hasStaffPermission(actor: Actor, permission: Permission): boolean {
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  return actor.emailVerified && Boolean(staff) && staff!.includes(permission);
}

export function hasPermission(actor: Actor, permission: Permission): boolean {
  if (!actor.emailVerified) return false;
  return permissionsFor(actor).has(permission);
}

export function assertPermission(actor: Actor, permission: Permission): void {
  if (!actor.emailVerified) throw new Error("Email verification required");
  if (!hasPermission(actor, permission)) {
    throw new Error("Forbidden");
  }
}

export function canReadTitle(
  actor: Actor,
  title: { ownerUserId: string; status: TitleStatus; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
): boolean {
  if (!actor.emailVerified) return false;
  const founderDualCapability = isFounderDualCapabilityActor(actor);
  if (
    (title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
    (!actor.internalRole || founderDualCapability)
  ) return hasPermission(actor, "title.read_own");
  if (actor.internalRole) return hasPermission(actor, "title.read_catalog");
  if (actor.accountType === "buyer") return ["LIVE_FOR_BUYERS","IN_NEGOTIATION","LICENSED","DELIVERED"].includes(title.status) && hasPermission(actor, "title.read_catalog");
  return false;
}

export function canMutateTitle(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
  ownerPermission: Permission,
  staffPermission: Permission,
): boolean {
  if (!actor.emailVerified) return false;
  const founderDualCapability = isFounderDualCapabilityActor(actor);
  if (actor.internalRole && !founderDualCapability) return hasPermission(actor, staffPermission);
  return (
    (title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
    hasPermission(actor, ownerPermission)
  );
}

export function canOperateOnTitle(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
  ownerPermission: Permission,
  staffPermission: Permission | null = null,
): boolean {
  if (!actor.emailVerified) return false;
  const founderDualCapability = isFounderDualCapabilityActor(actor);
  if (actor.internalRole && !founderDualCapability) return staffPermission ? hasPermission(actor, staffPermission) : false;
  return (
    (title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
    hasPermission(actor, ownerPermission)
  );
}

export function workspaceHome(actor: Actor): string {
  // Resolve the post-auth destination from the server-backed Bridge profile.
  // Signup query parameters are intent only and never grant privileges.
  if (canAccessDashboard(actor)) return "/dashboard";
  if (actor.internalRole === "qc_reviewer") return "/internal?desk=qc";
  if (actor.internalRole) return "/internal";
  if (actor.accountType === "independent_creator") return "/creator";
  if (actor.accountType === "studio") return "/studio";
  if (actor.accountType === "buyer") return "/buyer";
  if (actor.accountType === "investor") return "/investor";
  return "/";
}

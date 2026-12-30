import { PERMISSIONS, type AccountType, type InternalRole, type Permission, type TitleStatus } from "./types.ts";

const INTERNAL_PERMISSIONS: Record<InternalRole, readonly Permission[]> = {
  viewer: ["title.read_catalog", "audit.read"],
  qc_reviewer: ["title.read_catalog", "title.qc_review", "asset.sign_download", "audit.read"],
  legal_reviewer: [
    "title.rights_review",
    "asset.sign_download",
    "audit.read",
  ],
  finance: [
    "title.read_catalog",
    "finance.read",
    "finance.configure",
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
};

export type Actor = {
  userId: string;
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
 * explicitly assigned independent-creator founder dual-capability account.
 */
/** Internal company mailboxes cannot establish independent Legal Reviewer eligibility. */
export function isEligibleLegalReviewerInviteEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const domain = normalized.split("@").at(-1) ?? "";
  return Boolean(domain) && !["crayonspictures.in", "crayonspictures.com", "streamvista.in"].includes(domain);
}

export function isValidInternalRoleAssignment(
  accountType: AccountType,
  internalRole: InternalRole | null,
  organizationId?: string | null,
): boolean {
  if (internalRole === "super_admin" && accountType !== "independent_creator") return false;
  // Legal Reviewer is an independent external assessor, never a Studio-affiliated staff role.
  if (internalRole === "legal_reviewer" && (accountType !== "independent_creator" || organizationId != null)) return false;
  return true;
}

/** Server-side data scopes for sensitive workflow payloads. */
export function canAccessLegalDesk(actor: Actor): boolean {
  // Legal is a narrow data boundary: assigned Legal Reviewers and verified
  // Super Admin only. Admin Workstations access must never widen this scope.
  return actor.emailVerified &&
    (actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin");
}

export function canReadLegalReviewData(actor: Actor): boolean {
  // Existing verified Admin workstation access is retained for Admin/Super
  // Admin. Legal Reviewer receives only the dedicated rights-review permission;
  // that permission does not grant the broader workstation route or catalog.
  return canAccessAdminWorkstations(actor) || hasPermission(actor, "title.rights_review");
}

export function canReadQcReviewData(actor: Actor): boolean {
  // Admin/Super Admin may inspect findings; only QC Reviewer and Super Admin
  // receive the dedicated QC review permission/action.
  return canAccessAdminWorkstations(actor) || hasPermission(actor, "title.qc_review");
}

export function permissionsFor(actor: Actor): Set<Permission> {
  // Internal staff identities are governed by their explicit staff role.
  // Account-type powers must never silently widen a staff role (for example,
  // a viewer profile whose account_type happens to be independent_creator).
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  if (staff) return new Set<Permission>(staff);
  return new Set<Permission>(ACCOUNT_PERMISSIONS[actor.accountType] ?? []);
}

/**
 * Delivery/vendor operations are internal work. Creator, Studio and cinema
 * owner accounts only ever see the plain-language status of their own
 * titles; they never create, assign, complete or sign off vendor jobs.
 * Buyer and Investor accounts have no delivery surface at all.
 */
export function canManageDeliveryJobs(actor: Actor): boolean {
  return Boolean(actor.internalRole) && hasPermission(actor, "title.deliver");
}

export function canViewOwnDeliveryStatus(actor: Actor): boolean {
  if (!actor.emailVerified) return false;
  if (canManageDeliveryJobs(actor)) return true;
  return !actor.internalRole &&
    (actor.accountType === "independent_creator" || actor.accountType === "studio");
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
  if (actor.internalRole) return actor.internalRole !== "legal_reviewer" && hasPermission(actor, "title.read_catalog");
  return (
    (actor.accountType === "independent_creator" || actor.accountType === "studio") &&
    hasPermission(actor, "title.read_own")
  );
}

export function sharesStudioOrganization(
  actor: Actor,
  title: { ownerUserId: string; ownerAccountType?: AccountType; ownerOrganizationId?: string | null },
): boolean {
  const actorOrg = actor.organizationId;
  const ownerOrg = title.ownerOrganizationId;
  return Boolean(
    !actor.internalRole &&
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
  // Independent Legal Reviewer appointments are reserved to Super Admin.
  admin: ["viewer", "qc_reviewer", "finance", "admin"],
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
  return actor.internalRole
    ? hasStaffPermission(actor, permission)
    : hasAccountPermission(actor, permission);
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
  if (
    (title.ownerUserId === actor.userId || sharesStudioOrganization(actor, title)) &&
    !actor.internalRole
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
  if (actor.internalRole) return hasPermission(actor, staffPermission);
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
  if (actor.internalRole) return staffPermission ? hasPermission(actor, staffPermission) : false;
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
  if (actor.internalRole === "legal_reviewer") return "/admin/legal";
  if (actor.internalRole) return "/internal";
  if (actor.accountType === "independent_creator") return "/creator";
  if (actor.accountType === "studio") return "/studio";
  if (actor.accountType === "buyer") return "/buyer";
  if (actor.accountType === "investor") return "/investor";
  return "/";
}

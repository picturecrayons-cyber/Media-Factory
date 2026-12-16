import { type AccountType, type InternalRole, type Permission, type StudioMembershipRole, type TitleStatus } from "./types.ts";

const INTERNAL_PERMISSIONS: Record<InternalRole, readonly Permission[]> = {
  viewer: ["title.read_catalog", "audit.read"],
  qc_reviewer: ["title.read_catalog", "title.qc_review", "delivery.read", "asset.sign_download", "audit.read"],
  legal_reviewer: [
    "title.read_catalog",
    "title.rights_review",
    "delivery.read",
    "asset.sign_download",
    "audit.read",
  ],
  finance: [
    "title.read_catalog",
    "finance.read",
    "finance.record_settlement",
    "entitlement.read_own",
    "delivery.read",
    "delivery.read_finance",
    "audit.read",
  ],
  admin: [
    "title.read_catalog",
    "story_concept.curate",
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
  // Explicit least-privilege internal grants. New permissions are NOT inherited.
  // Legal review, QC review and their evidence remain with independent reviewers.
  super_admin: [
    "title.ingest_internal",
    "title.create",
    "title.read_catalog",
    "title.merge_duplicate",
    "title.approve",
    "title.legal_final_approve",
    "story_concept.curate",
    "title.license",
    "title.negotiate",
    "title.deliver",
    "asset.sign_upload",
    "asset.sign_download",
    "payment.create_order",
    "service.quote_create",
    "service.order_create",
    "service.fulfill",
    "entitlement.read_own",
    "finance.read",
    "finance.configure",
    "finance.record_settlement",
    "delivery.read",
    "delivery.read_finance",
    "users.invite_internal",
    "audit.read",
    "loop.publish",
    "loop.revoke",
    "loop.certify_playback",
  ],
};

const STUDIO_ROLE_PERMISSIONS: Record<StudioMembershipRole, readonly Permission[]> = {
  owner: ["title.create", "title.read_own", "title.update_own", "title.advance_upload", "service.quote_create", "service.order_create", "asset.sign_upload", "asset.sign_download", "entitlement.read_own", "delivery.read", "delivery.read_finance", "studio.finance.read", "studio.production.read", "studio.services.read", "studio.licensing.read", "studio.licensing.manage"],
  admin: ["title.create", "title.read_own", "title.update_own", "title.advance_upload", "service.quote_create", "service.order_create", "asset.sign_upload", "asset.sign_download", "entitlement.read_own", "delivery.read", "delivery.read_finance", "studio.finance.read", "studio.production.read", "studio.services.read", "studio.licensing.read", "studio.licensing.manage"],
  producer: ["title.create", "title.read_own", "title.update_own", "title.advance_upload", "service.quote_create", "service.order_create", "asset.sign_upload", "asset.sign_download", "entitlement.read_own", "delivery.read", "studio.production.read", "studio.services.read"],
  finance: ["title.read_own", "entitlement.read_own", "delivery.read", "delivery.read_finance", "studio.finance.read", "studio.services.read", "studio.licensing.read"],
  project_member: ["title.read_own", "asset.sign_download", "delivery.read", "studio.production.read"],
  read_only: ["title.read_own", "delivery.read", "studio.production.read"],
  dit: ["title.read_own", "asset.sign_download", "delivery.read", "studio.production.read"],
  // Existing rows using the historical `member` value retain read-only project access.
  member: ["title.read_own", "asset.sign_download", "delivery.read", "studio.production.read"],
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
  /** Active organization-scoped Studio role, resolved only by the server. */
  membershipRole?: StudioMembershipRole | null;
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
 * Internal staff roles are separate from public SaaS account types. The
 * founder dual-capability identity remains an explicitly assigned
 * independent-creator profile; Studio/Buyer/Investor profiles cannot carry
 * internal staff roles.
 */
export function isValidInternalRoleAssignment(accountType: AccountType, internalRole: InternalRole | null): boolean {
  // Internal staff identities continue to use the independent-creator profile
  // type. The one designated Studio founder may retain Studio while holding
  // an explicit Super Admin grant; no other Studio/internal-role pairing is valid.
  if (internalRole === null) return true;
  if (accountType === "independent_creator") return true;
  return accountType === "studio" && internalRole === "super_admin";
}

/** Server-side data scopes for sensitive workflow payloads. */
export function canReadLegalReviewData(actor: Actor): boolean {
  // Legal evidence is visible to the designated Legal Reviewer and the separate final approver.
  return hasPermission(actor, "title.rights_review") || hasPermission(actor, "title.legal_final_approve");
}

export function canReadQcReviewData(actor: Actor): boolean {
  // QC findings are visible only to the designated independent QC Reviewer.
  return hasPermission(actor, "title.qc_review");
}

export function permissionsFor(actor: Actor): Set<Permission> {
  // Internal staff identities are governed by their explicit staff role.
  // Account-type powers must never silently widen a staff role (for example,
  // a viewer profile whose account_type happens to be independent_creator).
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  if (staff) return new Set<Permission>(staff);
  if (actor.accountType === "studio") {
    const role = actor.membershipRole;
    return new Set<Permission>(role ? STUDIO_ROLE_PERMISSIONS[role] : []);
  }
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
  admin: ["viewer", "qc_reviewer", "legal_reviewer", "finance", "admin"],
  // The Global Super Admin is a singleton; no operator may create another one.
  super_admin: ["viewer", "qc_reviewer", "legal_reviewer", "finance", "admin"],
};

export function canGrantInternalRole(actor: Actor, role: InternalRole): boolean {
  if (!actor.emailVerified || !actor.internalRole || role === "super_admin") return false;
  return ROLE_GRANTS[actor.internalRole].includes(role);
}

export function hasAccountPermission(actor: Actor, permission: Permission): boolean {
  if (!actor.emailVerified || actor.internalRole) return false;
  if (actor.accountType === "studio") {
    const role = actor.membershipRole;
    return Boolean(role && STUDIO_ROLE_PERMISSIONS[role].includes(permission));
  }
  return ACCOUNT_PERMISSIONS[actor.accountType].includes(permission);
}

export function hasStaffPermission(actor: Actor, permission: Permission): boolean {
  const staff = actor.internalRole ? INTERNAL_PERMISSIONS[actor.internalRole] : undefined;
  return actor.emailVerified && Boolean(staff) && staff!.includes(permission);
}

export function hasPermission(actor: Actor, permission: Permission): boolean {
  if (!actor.emailVerified) return false;
  if (actor.internalRole && !isValidInternalRoleAssignment(actor.accountType, actor.internalRole)) return false;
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
  if (actor.internalRole) return "/internal";
  if (actor.accountType === "independent_creator") return "/creator";
  if (actor.accountType === "studio") return "/studio";
  if (actor.accountType === "buyer") return "/buyer";
  if (actor.accountType === "investor") return "/investor";
  return "/";
}

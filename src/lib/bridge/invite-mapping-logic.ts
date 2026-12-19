/**
 * Pure rules for Super Admin one-click invitations + title audience
 * mapping (Abijith, 2026-12-19): button click -> backend does email,
 * notification, access and audit automatically. Human decisions stay
 * human: who is invited, which titles map to whom, any comp preview.
 */

export const INVITE_ROLES = ["creator", "studio", "buyer", "investor", "cinema_owner"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

/** Account type created when an invite is accepted at onboarding. */
export function accountTypeForInviteRole(role: InviteRole): string {
  // Cinema owners sign in with a creator workspace; title ownership is
  // assigned separately by the owner workflow, never by the invite alone.
  return role === "creator" || role === "cinema_owner" ? "independent_creator" : role;
}

/** Private channel an invite role maps titles into, if any. */
export function channelForInviteRole(role: InviteRole): "buyer" | "investor" | "owner" | null {
  if (role === "buyer") return "buyer";
  if (role === "investor") return "investor";
  if (role === "cinema_owner") return "owner";
  return null;
}

export function inviteRoleLabel(role: string): string {
  switch (role) {
    case "creator": return "Creator";
    case "studio": return "Studio";
    case "buyer": return "Buyer";
    case "investor": return "Investor";
    case "cinema_owner": return "Cinema Owner";
    default: return role;
  }
}

export type InviteStatus = "pending" | "accepted" | "revoked" | "expired";

export function inviteStatus(row: {
  acceptedAt: string | Date | null;
  revokedAt: string | Date | null;
  expiresAt: string | Date;
}, now = new Date()): InviteStatus {
  if (row.acceptedAt) return "accepted";
  if (row.revokedAt) return "revoked";
  if (new Date(row.expiresAt) < now) return "expired";
  return "pending";
}

/** Only a verified Super Admin invites, maps, unmaps or comps. */
export function canManageInvites(internalRole: string | null, emailVerified: boolean): boolean {
  return emailVerified && internalRole === "super_admin";
}

/**
 * A mapped private title is visible only to the mapped account, or to
 * every account of that channel when Super Admin chose all-approved.
 * Internal roles use the admin desk, never the private view.
 */
export function canViewMappedTitle(
  accountType: string,
  internalRole: string | null,
  channel: "buyer" | "investor" | "owner",
  scope: "account" | "all_approved",
  mappedUserId: string | null,
  viewerUserId: string,
): boolean {
  if (internalRole) return false;
  if (channel === "owner") {
    return accountType === "independent_creator" && mappedUserId === viewerUserId;
  }
  if (accountType !== channel) return false;
  return scope === "all_approved" || mappedUserId === viewerUserId;
}

/** Honest badge: cleared only when every gate actually passes. */
export function mappedTitleBadge(gates: {
  rightsValid: boolean;
  legalApproved: boolean;
  qcPassed: boolean;
}): string {
  return gates.rightsValid && gates.legalApproved && gates.qcPassed
    ? "Rights, legal & QC cleared"
    : "Licensing enquiries open — availability and terms confirmed during enquiry";
}

/** Comp preview is never a default: explicit Super Admin choice + hours. */
export function validateLoopInvite(accessKind: string, compHours: number | null | undefined): string | null {
  if (accessKind === "rent") return null;
  if (accessKind !== "comp_preview") return "Unknown access kind";
  if (!compHours || compHours < 1 || compHours > 168) {
    return "Comp preview needs explicit hours between 1 and 168";
  }
  return null;
}

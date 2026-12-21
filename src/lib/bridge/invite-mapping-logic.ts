/**
 * Pure rules for Super Admin one-click invitations + title audience
 * mapping (Abijith, 2026-12-19): button click -> backend does email,
 * notification, access and audit automatically. Human decisions stay
 * human: who is invited, which titles map to whom, any comp preview.
 */
import { isObviousTestTitle } from "./test-title.ts";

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

/** Lifecycle states that may be shared externally once gates pass. */
export const MAPPABLE_TITLE_STATUSES = [
  "LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED",
] as const;

export type TitleEligibilityInput = {
  name: string;
  status: string;
  archived?: boolean;
  rightsValid: boolean;
  legalApproved: boolean;
  qcPassed: boolean;
};

/**
 * Buyer/investor mapping eligibility (audit 2026-12-20): draft,
 * preparing, test and archived titles never map externally, and the
 * "Ready & licensed" label must be backed by a VALID active rights
 * grant, recorded legal approval and passed QC — never the label alone.
 * Mapping grants enquiry visibility only, never playback/download.
 */
export function mappingEligibility(t: TitleEligibilityInput): { eligible: boolean; blockers: string[] } {
  const blockers: string[] = [];
  if (t.archived) blockers.push("Title is archived");
  if (isObviousTestTitle(t.name)) blockers.push("Test/internal title");
  if (!(MAPPABLE_TITLE_STATUSES as readonly string[]).includes(t.status)) {
    blockers.push(`Title is ${t.status}, not licensing-ready`);
  }
  if (!t.rightsValid) blockers.push("Rights grant not VALID/active");
  if (!t.legalApproved) blockers.push("Legal approval not recorded");
  if (!t.qcPassed) blockers.push("QC not passed");
  return { eligible: blockers.length === 0, blockers };
}

/** Film-specific Loop invites need an active authorised publication. */
export function loopInviteEligibility(t: {
  name: string; archived?: boolean; loopAuthorized: boolean;
}): { eligible: boolean; blockers: string[] } {
  const blockers: string[] = [];
  if (t.archived) blockers.push("Title is archived");
  if (isObviousTestTitle(t.name)) blockers.push("Test/internal title");
  if (!t.loopAuthorized) blockers.push("No active authorised Loop publication");
  return { eligible: blockers.length === 0, blockers };
}

/** Disambiguates duplicate names (e.g. repeated Aandaal) by canonical id. */
export function titleOptionLabel(t: {
  id: string; name: string; language?: string | null; year?: number | null; status: string;
}): string {
  const bits = [t.name, t.language, t.year, t.status, `#${t.id.slice(0, 8)}`].filter(Boolean);
  return bits.join(" · ");
}

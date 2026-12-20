import { isObviousTestTitle } from "./test-title.ts";

/**
 * Pure rules for the unified submission-to-channels flow:
 * Creator/Studio -> Super Admin -> Loop (public) / Buyers (private) /
 * Investors (private). Kept dependency-free so visibility and honesty
 * rules are unit-tested without a database.
 */

export type Channel = "buyer" | "investor";
export type ChannelAccessStatus = "pending" | "approved" | "rejected" | "none";

export type GateState = {
  rightsValid: boolean;
  legalApproved: boolean;
  qcPassed: boolean;
};

/** A private listing is visible only to an approved account of that channel. */
export function canViewPrivateListing(
  accountType: string,
  internalRole: string | null,
  channel: Channel,
  accessStatus: ChannelAccessStatus,
): boolean {
  if (internalRole) return false; // internal roles use the admin board, not the private catalogue
  if (accountType !== channel) return false;
  return accessStatus === "approved";
}

/** Only Super Admin lists/unlists and decides channel access. */
export function canManageChannels(internalRole: string | null, emailVerified: boolean): boolean {
  return emailVerified && internalRole === "super_admin";
}

/**
 * Honest status badge. "Cleared" is claimed only when a VALID rights
 * grant, legal approval and QC pass all hold; otherwise the listing
 * says enquiries are open and terms are confirmed during enquiry.
 */
export function channelBadge(gates: GateState): { cleared: boolean; label: string } {
  const cleared = gates.rightsValid && gates.legalApproved && gates.qcPassed;
  return cleared
    ? { cleared, label: "Availability confirmed — enquire for terms" }
    : { cleared, label: "Enquiries open — availability and terms confirmed during enquiry" };
}

export type CompletenessInput = {
  name?: string | null;
  status?: string | null;
  archivedAt?: string | null;
  synopsis: string | null;
  language: string | null;
  year: number | null;
  runtimeMinutes: number | null;
  posterKey: string | null;
  masterKey: string | null;
};

/** What a submission still needs, shown to Super Admin and the owner. */
export function missingSubmissionItems(title: CompletenessInput): string[] {
  const missing: string[] = [];
  if (!title.synopsis?.trim()) missing.push("Synopsis");
  if (!title.language?.trim()) missing.push("Language");
  if (!title.year) missing.push("Release year");
  if (!title.runtimeMinutes) missing.push("Runtime");
  if (!title.posterKey) missing.push("Poster / artwork");
  if (!title.masterKey) missing.push("Master film");
  return missing;
}

export function completenessPercent(title: CompletenessInput): number {
  const total = 6;
  return Math.round(((total - missingSubmissionItems(title).length) / total) * 100);
}

/** Fields a private listing may expose — never keys, docs or owner contacts. */
export const PRIVATE_LISTING_FIELDS = [
  "titleId", "name", "synopsis", "language", "year", "runtimeMinutes",
  "status", "headline", "termsNote", "askAmountPaise", "badge",
] as const;

export function isPrivateListingFieldSafe(field: string): boolean {
  return (PRIVATE_LISTING_FIELDS as readonly string[]).includes(field);
}

/**
 * Channel eligibility (2026-12-20 Channels audit): a title may be listed
 * to Buyers/Investors only on canonical evidence — never a display label.
 * Test/internal, archived, draft/preparing/uploading/in-review titles are
 * excluded outright; the rest still need a complete package and the
 * rights/legal/QC gates. LICENSING_READY alone is not eligibility.
 */
export const CHANNEL_ELIGIBLE_STATUSES = new Set([
  "LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED",
  "DELIVERED", "PUBLISHED", "LIVE",
]);

export function channelEligibility(title: CompletenessInput, gates: GateState): {
  eligible: boolean;
  blockers: string[];
} {
  const blockers: string[] = [];
  if (title.name && isObviousTestTitle(title.name))
    blockers.push("Test/internal title — channel routing is blocked");
  if (title.archivedAt) blockers.push("Archived title — channel routing is blocked");
  if (!title.status || !CHANNEL_ELIGIBLE_STATUSES.has(title.status))
    blockers.push(`Status ${title.status ?? "unknown"} is not channel-eligible yet`);
  for (const item of missingSubmissionItems(title)) blockers.push(`Missing ${item.toLowerCase()}`);
  if (!gates.rightsValid) blockers.push("Rights grant not VALID");
  if (!gates.legalApproved) blockers.push("Legal review not approved");
  if (!gates.qcPassed) blockers.push("QC not passed");
  return { eligible: blockers.length === 0, blockers };
}

/** Test/archived rows never appear in the Channels routing desk. */
export function isHiddenFromChannelBoard(title: { name: string; archivedAt?: string | null }): boolean {
  return Boolean(title.archivedAt) || isObviousTestTitle(title.name);
}

/**
 * Automatic routing evaluation: backend decides readiness, humans decide
 * the channel. Ready = channel-eligible on evidence (see above).
 */
export function routingReadiness(title: CompletenessInput, gates: GateState): {
  ready: boolean;
  blockers: string[];
} {
  const { eligible, blockers } = channelEligibility(title, gates);
  return { ready: eligible, blockers };
}

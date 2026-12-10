/**
 * Canonical Crayons Bridge defaults for new title rights drafts.
 * These are proposed terms only; they never grant or activate rights.
 */
export const GENERAL_DEFAULT_RIGHTS_TEMPLATE = {
  id: "CRAYONS_BRIDGE_GENERAL_RIGHTS",
  version: "1.0.0",
  termYears: 5,
  territories: ["WORLDWIDE"] as const,
  languages: ["ALL"] as const,
  exclusivity: "NON_EXCLUSIVE" as const,
  revenueShare: {
    mode: "WATERFALL" as const,
    rightsOwnerPct: 50,
    bridgePoolPct: 50,
    bridgeShareOfPoolPct: 80,
    loopShareOfPoolPct: 20,
    effective: {
      rightsOwnerPct: 50,
      bridgePct: 40,
      loopPct: 10,
    },
  },
  loopPlatformTerm: "ONGOING_UNTIL_REVOKED" as const,
  buyerSublicenceTermYears: 5,
  thirdPartySublicensing: "ALLOW_WITHIN_APPROVED_SCOPE" as const,
  mandatoryGates: [
    "EXECUTED_AGREEMENT",
    "OWNER_ACCEPTANCE",
    "CONFIRMED_LICENCE_DATES",
    "INDEPENDENT_LEGAL_APPROVAL",
    "DESTINATION_SPECIFIC_BUYER_APPROVAL",
  ] as const,
} as const;

/** Derive the five-year end date only after the owner confirms a start date. */
export function defaultRightsWindowEnd(start: string | Date): string {
  const date = new Date(start);
  if (!Number.isFinite(date.getTime())) throw new Error("A valid confirmed licence start date is required");
  date.setUTCFullYear(date.getUTCFullYear() + GENERAL_DEFAULT_RIGHTS_TEMPLATE.termYears);
  return date.toISOString();
}

import { isObviousTestTitle } from "./test-title.ts";

/**
 * Buyer-release gate evidence (Abijith, 2026-12-20): the Buyer Release desk
 * showed OTT READY / Packaging COMPLETE / Curation APPROVED / Delivery READY
 * buttons for every title — draft, test, concept and in-review titles
 * included — and the server certified any gate on click with no evidence
 * check. Missing evidence must never become READY.
 *
 * A gate may only be certified (PASS) for a finished film that has reached
 * LICENSING_READY (or beyond) and whose canonical evidence for that gate is
 * present. HOLD / FAIL / REVOKE stay available: moving a gate backwards is
 * always fail-closed.
 */

export type BuyerGate = "OTT" | "PACKAGING" | "CURATION" | "DELIVERY";

export const BUYER_GATE_PASS_VALUE: Record<BuyerGate, string> = {
  OTT: "READY",
  PACKAGING: "COMPLETE",
  CURATION: "APPROVED",
  DELIVERY: "READY",
};

export type BuyerGateEvidence = {
  /** Latest QC case for the canonical title is PASSED. */
  qcPassed: boolean;
  /** Latest legal case for the canonical title is APPROVED. */
  legalApproved: boolean;
  /** A VALID rights grant with an active window exists. */
  validGrant: boolean;
  /** Sealed verified master + artwork pointers reconcile to title assets. */
  verifiedMasterAndArtwork: boolean;
  /** A destination package is READY / AUTHORIZED / DELIVERED. */
  destinationPackageReady: boolean;
  /** Current certification values, keyed by gate (null = never certified). */
  certified: Record<BuyerGate, string | null>;
};

export type BuyerGateTitle = {
  name: string;
  status: string;
  submissionType?: string | null;
};

const ELIGIBLE_STATUSES = new Set([
  "LICENSING_READY",
  "LIVE_FOR_BUYERS",
  "IN_NEGOTIATION",
  "LICENSED",
  "DELIVERED",
]);

/** Why a title cannot enter Buyer Release at all, or null when it can. */
export function buyerReleaseExclusion(title: BuyerGateTitle): string | null {
  if (title.submissionType && title.submissionType !== "finished_film") {
    return "Story / Concept submission — not a finished film";
  }
  if (isObviousTestTitle(title.name)) return "Test title";
  if (!ELIGIBLE_STATUSES.has(title.status)) {
    return `Still ${title.status} — buyer gates open at LICENSING_READY`;
  }
  return null;
}

const GATE_REQUIREMENTS: Record<
  BuyerGate,
  { key: keyof Omit<BuyerGateEvidence, "certified">; label: string }[]
> = {
  OTT: [
    { key: "qcPassed", label: "latest QC PASSED" },
    { key: "legalApproved", label: "latest legal APPROVED" },
    { key: "validGrant", label: "VALID rights grant in window" },
    { key: "verifiedMasterAndArtwork", label: "verified master + artwork" },
  ],
  PACKAGING: [
    { key: "qcPassed", label: "latest QC PASSED" },
    { key: "verifiedMasterAndArtwork", label: "verified master + artwork" },
  ],
  CURATION: [
    { key: "legalApproved", label: "latest legal APPROVED" },
    { key: "validGrant", label: "VALID rights grant in window" },
  ],
  DELIVERY: [
    { key: "qcPassed", label: "latest QC PASSED" },
    { key: "legalApproved", label: "latest legal APPROVED" },
    { key: "validGrant", label: "VALID rights grant in window" },
    { key: "verifiedMasterAndArtwork", label: "verified master + artwork" },
    // No destination-package requirement here: the package is created by
    // Loop publication, which itself requires delivery READY — requiring a
    // package first would deadlock first publication. Buyer visibility
    // (bridge_title_buyer_visibility) still requires a READY package.
  ],
};

/**
 * Evidence still missing before `gate` may be certified PASS for this title.
 * Empty array = certification is allowed. Delivery additionally requires the
 * other three gates to already be certified, so gates cannot be skipped.
 */
export function missingBuyerGateEvidence(
  title: BuyerGateTitle,
  gate: BuyerGate,
  evidence: BuyerGateEvidence,
): string[] {
  const exclusion = buyerReleaseExclusion(title);
  if (exclusion) return [exclusion];
  const missing = GATE_REQUIREMENTS[gate]
    .filter((req) => !evidence[req.key])
    .map((req) => req.label);
  if (gate === "DELIVERY") {
    for (const other of ["OTT", "PACKAGING", "CURATION"] as BuyerGate[]) {
      if (evidence.certified[other] !== BUYER_GATE_PASS_VALUE[other]) {
        missing.push(`${other} gate certified first`);
      }
    }
  }
  return missing;
}

/** Display state for one gate: never READY without a stored certification. */
export function buyerGateDisplayState(
  gate: BuyerGate,
  certifiedValue: string | null | undefined,
): "READY" | "BLOCKED" | "PENDING" {
  if (!certifiedValue || certifiedValue === "HOLD") return "PENDING";
  if (certifiedValue === BUYER_GATE_PASS_VALUE[gate]) return "READY";
  return "BLOCKED";
}

// Canonical LICENSING_READY calculation (Abijith CMS audit, 2026-12-20).
// The stored bridge_titles.status is a workflow marker, not evidence: titles
// were shown "LICENSING READY" in the CMS while their grant was still DRAFT
// and chain-of-title evidence was missing. Readiness is therefore derived
// fail-closed from current verified records; any missing or conflicting
// record produces NOT READY with the named blockers.

export type LicensingChecks = {
  metadata: boolean;
  /** VALID grant for this canonical title, covering its own language, active window. */
  rightsGrant: boolean;
  rightsEvidence: boolean;
  legalApproval: boolean;
  legalEvidence: boolean;
  qcPass: boolean;
  privateScreener: boolean;
  verifiedMaster: boolean;
  requiredArtwork: boolean;
  destinationPackage: boolean;
};

export const LICENSING_CHECK_LABELS: Record<keyof LicensingChecks, string> = {
  metadata: "metadata",
  rightsGrant: "valid rights grant for title language",
  rightsEvidence: "rights evidence",
  legalApproval: "legal approval",
  legalEvidence: "legal evidence",
  qcPass: "QC pass",
  privateScreener: "private screener",
  verifiedMaster: "verified master",
  requiredArtwork: "required artwork",
  destinationPackage: "destination package",
};

const READY_STORED_STATUSES = new Set([
  "LICENSING_READY",
  "LIVE_FOR_BUYERS",
  "IN_NEGOTIATION",
  "LICENSED",
  "DELIVERED",
]);

export type LicensingReadiness = {
  /** True only when every canonical check passes. Never inferred from stored status. */
  ready: boolean;
  blockers: string[];
  /** Display label: LICENSING READY only when ready; NOT READY when the stored
   *  status claims readiness the evidence does not support. */
  label: string;
  /** Stored status claimed readiness but evidence fails — stale/conflicting record. */
  storedStatusConflict: boolean;
};

export function licensingReadiness(
  storedStatus: string | null | undefined,
  checks: LicensingChecks,
): LicensingReadiness {
  const blockers = (Object.keys(LICENSING_CHECK_LABELS) as Array<keyof LicensingChecks>)
    .filter((key) => !checks[key])
    .map((key) => LICENSING_CHECK_LABELS[key]);
  const ready = blockers.length === 0;
  const storedClaimsReady = READY_STORED_STATUSES.has(String(storedStatus ?? "").toUpperCase());
  return {
    ready,
    blockers,
    label: ready
      ? "LICENSING READY"
      : storedClaimsReady
        ? "NOT READY"
        : String(storedStatus ?? "DRAFT").replaceAll("_", " "),
    storedStatusConflict: storedClaimsReady && !ready,
  };
}

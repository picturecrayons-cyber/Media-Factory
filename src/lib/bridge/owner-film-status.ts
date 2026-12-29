export type OwnerStatusGates = {
  rightsValid: boolean;
  legalApproved: boolean;
  qcPassed: boolean;
};

const CLEARANCE_STATUSES = new Set([
  "LICENSING_READY",
  "LIVE_FOR_BUYERS",
  "IN_NEGOTIATION",
  "LICENSED",
  "DELIVERED",
]);

const CLEARED_STAGE = "licensed";
const REVIEW_STAGE = "under-review";

export function hasCurrentOwnerClearance(gates: OwnerStatusGates | null | undefined): boolean {
  return Boolean(gates?.rightsValid && gates.legalApproved && gates.qcPassed);
}

/**
 * A lifecycle status alone is not proof of current clearance.
 * If any current rights/legal/QC gate is missing (or not loaded), keep
 * advanced lifecycle statuses in Bridge review until the gates are verified.
 */
export function ownerStatusStage(
  status: string,
  gates: OwnerStatusGates | null | undefined,
): string {
  if (CLEARANCE_STATUSES.has(status) && !hasCurrentOwnerClearance(gates)) return REVIEW_STAGE;
  if (status === "DRAFT") return "draft";
  if (status === "UPLOADING" || status === "PREPARING") return "submitted";
  if (status === "QC_REVIEW" || status === "RIGHTS_REVIEW") return REVIEW_STAGE;
  if (CLEARANCE_STATUSES.has(status)) return CLEARED_STAGE;
  if (status === "REJECTED" || status === "CHANGES_REQUESTED") return "returned";
  return REVIEW_STAGE;
}

export function ownerStatusLabel(
  status: string,
  gates: OwnerStatusGates | null | undefined,
): string {
  if (CLEARANCE_STATUSES.has(status) && !hasCurrentOwnerClearance(gates)) {
    return "With Bridge for review";
  }
  switch (status) {
    case "DRAFT":
    case "UPLOADING":
    case "PREPARING":
      return "Preparing your film";
    case "QC_REVIEW":
    case "RIGHTS_REVIEW":
      return "With Bridge for review";
    case "LICENSING_READY":
      return "Rights, legal & QC cleared";
    case "LIVE_FOR_BUYERS":
      return "Live for buyers";
    case "IN_NEGOTIATION":
      return "In discussion";
    case "LICENSED":
      return "Licensed";
    case "DELIVERED":
      return "Delivered";
    case "REJECTED":
      return "Returned for correction";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    default:
      return "With Bridge";
  }
}

export function ownerStatusNextStep(
  status: string,
  missing: string[],
  agreementPending: boolean,
  gates: OwnerStatusGates | null | undefined,
): { text: string; yours: boolean } {
  if (CLEARANCE_STATUSES.has(status) && !hasCurrentOwnerClearance(gates)) {
    return {
      text: "Bridge is checking current rights, legal and QC evidence. Follow the action required above if a document is requested.",
      yours: false,
    };
  }
  if (CLEARANCE_STATUSES.has(status) && hasCurrentOwnerClearance(gates)) {
    return {
      text: "Current rights, legal and QC checks are complete. Buyer and Loop listing status is shown separately below.",
      yours: false,
    };
  }
  if (status === "DRAFT") return { text: "Next: start uploading your film files.", yours: true };
  if (status === "UPLOADING" || status === "PREPARING") {
    return {
      text: missing.length
        ? `Next: add ${missing.slice(0, 2).join(" and ")}.`
        : "Next: finish uploading, then submit for review.",
      yours: true,
    };
  }
  if (status === "REJECTED" || status === "CHANGES_REQUESTED") {
    return { text: "Bridge returned this — open the film, fix what was asked, and resubmit.", yours: true };
  }
  if (missing.length) return { text: `Next: add ${missing.slice(0, 2).join(" and ")}.`, yours: true };
  if (agreementPending) {
    return {
      text: "Next: open the film and check your agreement — sign it if Bridge has sent it.",
      yours: true,
    };
  }
  return { text: "Bridge is reviewing and will notify you of the next step.", yours: false };
}

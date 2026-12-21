export type OwnerNextStep = {
  owner: "owner" | "bridge_legal" | "bridge" | "none";
  heading: string;
  action: string;
  detail: string;
  target: "upload" | "agreement" | "updates" | "film";
};

/**
 * Derive the next movement from persisted workflow facts, never from a
 * display label. Agreement acceptance and Legal approval are separate:
 * PENDING_OWNER_ACCEPTANCE belongs to the owner; OWNER_ACCEPTED belongs
 * to Bridge Legal until its independent review is complete.
 */
export function deriveOwnerNextStep(input: {
  status: string;
  missing: string[];
  ownerLicenseStatus: string | null;
}): OwnerNextStep {
  const { status, missing, ownerLicenseStatus } = input;
  if (ownerLicenseStatus === "PENDING_OWNER_ACCEPTANCE") {
    return {
      owner: "owner",
      heading: "Your turn",
      action: "Review and accept the licence agreement.",
      detail: "A licence agreement is waiting for your review and acceptance.",
      target: "agreement",
    };
  }
  if (ownerLicenseStatus === "OWNER_ACCEPTED") {
    return {
      owner: "bridge_legal",
      heading: "Bridge Legal Approval",
      action: "Agreement signed. Bridge Legal team is reviewing the ownership documents.",
      detail: "Owner action: None. Nothing to do — Bridge will notify you when its review is complete.",
      target: "updates",
    };
  }
  if (status === "REJECTED" || status === "CHANGES_REQUESTED") {
    return {
      owner: "owner",
      heading: "Your turn",
      action: "Bridge returned this film. Open the workspace and complete the requested corrections.",
      detail: "A correction was requested by Bridge.",
      target: "film",
    };
  }
  if (["DRAFT", "UPLOADING", "PREPARING"].includes(status)) {
    return {
      owner: "owner",
      heading: "Your turn",
      action: missing.length
        ? `Add the missing items: ${missing.slice(0, 3).join(", ")}.`
        : "Finish preparing your film and submit it for review.",
      detail: "Complete the outstanding submission work in your film workspace.",
      target: "upload",
    };
  }
  if (["LICENSED", "DELIVERED", "LIVE_FOR_BUYERS", "LICENSING_READY"].includes(status)) {
    return {
      owner: "none",
      heading: "Nothing to do",
      action: "Nothing to do — Bridge will notify you of enquiries or updates.",
      detail: "No Owner action is currently recorded.",
      target: "updates",
    };
  }
  return {
    owner: "bridge",
    heading: "Bridge's turn",
    action: "Bridge is reviewing your film and will notify you when an action is needed.",
    detail: "Nothing to do — Bridge will notify you.",
    target: "updates",
  };
}

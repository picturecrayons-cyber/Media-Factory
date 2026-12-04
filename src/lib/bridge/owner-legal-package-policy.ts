export function canClaimOwnerLegalPackage(input: {
  accountType: string;
  internalRole: string | null;
  actorUserId: string;
  claimantUserId: string;
  claimantOrganizationId: string | null;
}): boolean {
  return input.internalRole === null &&
    input.accountType === "independent_creator" &&
    input.actorUserId === input.claimantUserId &&
    input.claimantOrganizationId === null;
}

export function canReviewOwnerLegalPackage(input: {
  internalRole: string | null;
  actorUserId: string;
  claimantUserId: string;
  submittedBy: string;
}): boolean {
  return input.internalRole === "legal_reviewer" &&
    input.actorUserId !== input.claimantUserId &&
    input.actorUserId !== input.submittedBy;
}

export function canResubmitOwnerLegalPackage(latestStatus: string | null): boolean {
  return latestStatus === null || latestStatus === "LEGAL_CORRECTIONS_REQUIRED";
}

export function ownerLegalDecisionStatus(decision: "APPROVE" | "REQUEST_CORRECTIONS" | "REJECT") {
  return decision === "APPROVE" ? "LEGAL_APPROVED" :
    decision === "REQUEST_CORRECTIONS" ? "LEGAL_CORRECTIONS_REQUIRED" : "LEGAL_REJECTED";
}

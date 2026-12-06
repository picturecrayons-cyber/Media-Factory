export type OwnerAdminSubmissionReadinessInput = {
  titleStatus: string;
  masterKey: string | null;
  posterKey: string | null;
  masterAssetVerified: boolean;
  artworkAssetVerified: boolean;
  activeStudioMembership: boolean;
};

export function evaluateOwnerAdminSubmissionReadiness(input: OwnerAdminSubmissionReadinessInput) {
  const masterReady = Boolean(input.masterKey) && input.masterAssetVerified;
  const artworkReady = Boolean(input.posterKey) && input.artworkAssetVerified;
  return {
    masterReady,
    artworkReady,
    activeStudioMembership: input.activeStudioMembership,
    eligible: input.titleStatus === "PREPARING" && masterReady && artworkReady && input.activeStudioMembership,
  };
}

/**
 * A Super Admin may administer intake, but may not decide a package they
 * submitted, own, or actively belong to through its Studio organization.
 */
export function isOwnerSubmissionReviewer(input: {
  actorUserId: string;
  submittedBy: string | null;
  ownerUserId: string;
  activeStudioMembership: boolean;
}): boolean {
  return input.actorUserId === input.submittedBy ||
    input.actorUserId === input.ownerUserId ||
    input.activeStudioMembership;
}

export function canResubmitOwnerAdminSubmission(status: string | null | undefined): boolean {
  return status == null || status === "DRAFT" || status === "NEEDS_CORRECTION";
}

/** Super Admin performs Legal Review in the initial MVP; the legacy dedicated role remains compatible. */
export function canPerformOwnerLegalReview(internalRole: string | null | undefined): boolean {
  return internalRole === "super_admin" || internalRole === "legal_reviewer";
}

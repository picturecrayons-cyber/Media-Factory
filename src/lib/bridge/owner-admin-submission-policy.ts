export type OwnerAdminSubmissionReadinessInput = {
  titleStatus: string;
  masterKey: string | null;
  posterKey: string | null;
  masterAssetVerified: boolean;
  verticalPosterVerified: boolean;
  horizontalArtworkVerified: boolean;
  thumbnailVerified: boolean;
  activeStudioMembership: boolean;
};

export function evaluateOwnerAdminSubmissionReadiness(input: OwnerAdminSubmissionReadinessInput) {
  const masterReady = Boolean(input.masterKey) && input.masterAssetVerified;
  const verticalPosterReady = Boolean(input.posterKey) && input.verticalPosterVerified;
  const horizontalArtworkReady = input.horizontalArtworkVerified;
  const thumbnailReady = input.thumbnailVerified;
  return {
    masterReady,
    verticalPosterReady,
    horizontalArtworkReady,
    thumbnailReady,
    activeStudioMembership: input.activeStudioMembership,
    eligible:
      input.titleStatus === "PREPARING" &&
      masterReady &&
      verticalPosterReady &&
      horizontalArtworkReady &&
      thumbnailReady &&
      input.activeStudioMembership,
  };
}

export function canResubmitOwnerAdminSubmission(status: string | null | undefined): boolean {
  return status == null || status === "DRAFT" || status === "NEEDS_CORRECTION";
}

export type TitleReadinessInput = {
  qcMatchesCurrentAssets: boolean;
  activeGrantMatchesTitleLanguage: boolean;
  territoryScopeVerified: boolean;
  legalApprovalMatchesGrant: boolean;
  independentReviewerAssigned: boolean;
  ownershipDocumentVerified: boolean;
  executedAgreementVerified: boolean;
  ownerAcceptedExactLicense: boolean;
  commercialTermsVerified: boolean;
  ottPreparationReady: boolean;
  packagingComplete: boolean;
  curationApproved: boolean;
  deliveryReady: boolean;
  destinationAuthorized: boolean;
  publicationWindowActive: boolean;
};

export function deriveTitleReadiness(input: TitleReadinessInput) {
  const rightsReady =
    input.activeGrantMatchesTitleLanguage &&
    input.territoryScopeVerified &&
    input.legalApprovalMatchesGrant &&
    input.independentReviewerAssigned &&
    input.ownershipDocumentVerified &&
    input.executedAgreementVerified;
  const licensingReady = rightsReady &&
    input.ownerAcceptedExactLicense &&
    input.commercialTermsVerified;
  const packageReady = licensingReady &&
    input.qcMatchesCurrentAssets &&
    input.ottPreparationReady &&
    input.packagingComplete &&
    input.curationApproved &&
    input.deliveryReady;
  const publishReady = packageReady &&
    input.destinationAuthorized &&
    input.publicationWindowActive;

  const checks: ReadonlyArray<readonly [string, boolean]> = [
      ["Current-asset QC approval", input.qcMatchesCurrentAssets],
      ["Active rights grant in the title's language", input.activeGrantMatchesTitleLanguage],
      ["Verified title-specific territory scope", input.territoryScopeVerified],
      ["Legal approval tied to this exact grant", input.legalApprovalMatchesGrant],
      ["Independent Legal Reviewer assignment", input.independentReviewerAssigned],
      ["Verified chain-of-title document", input.ownershipDocumentVerified],
      ["Verified executed distribution agreement", input.executedAgreementVerified],
      ["Owner acceptance of the exact licence", input.ownerAcceptedExactLicense],
      ["Verified title-specific commercial terms", input.commercialTermsVerified],
      ["OTT preparation", input.ottPreparationReady],
      ["Consumer packaging", input.packagingComplete],
      ["Editorial curation", input.curationApproved],
      ["Final delivery", input.deliveryReady],
      ["Bridge destination authorization", input.destinationAuthorized],
      ["Active publication window", input.publicationWindowActive],
  ];

  return {
    qc: input.qcMatchesCurrentAssets ? "READY" as const : "PENDING" as const,
    rights: rightsReady ? "READY" as const : "PENDING" as const,
    licensing: licensingReady ? "READY" as const : "PENDING" as const,
    publish: publishReady ? "READY" as const : "PENDING" as const,
    blockers: checks
.filter(([, passed]) => !passed).map(([label]) => label),
  };
}

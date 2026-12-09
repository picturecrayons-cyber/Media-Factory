export type FinishedFilmSubmissionReadiness = {
  authorizationConfirmed: boolean;
  verifiedMasterAndPoster: boolean;
  ownershipEvidenceRequired: number;
  ownershipEvidenceReceived: number;
};

/** Fail-closed preconditions for issuing a genuine Finished Film receipt. */
export function finishedFilmSubmissionBlockers(input: FinishedFilmSubmissionReadiness): string[] {
  const blockers: string[] = [];
  if (!input.authorizationConfirmed) blockers.push("Save the rightful owner's authority declaration.");
  if (!input.verifiedMasterAndPoster) blockers.push("Upload and verify the actual film master and poster artwork.");
  if (!Number.isInteger(input.ownershipEvidenceRequired) || input.ownershipEvidenceRequired < 1) {
    blockers.push("Initialize the title's private ownership-evidence checklist.");
  } else if (!Number.isInteger(input.ownershipEvidenceReceived) || input.ownershipEvidenceReceived < input.ownershipEvidenceRequired) {
    blockers.push("Upload every required ownership and authorization document privately.");
  }
  return blockers;
}

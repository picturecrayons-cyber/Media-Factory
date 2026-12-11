import test from "node:test";
import assert from "node:assert/strict";
import { finishedFilmSubmissionBlockers } from "./finished-film-submission-policy.ts";

test("blocks a receipt until owner declaration, real media and evidence are complete", () => {
  assert.deepEqual(finishedFilmSubmissionBlockers({
    authorizationConfirmed: false, verifiedMasterAndPoster: false,
    ownershipEvidenceRequired: 6, ownershipEvidenceReceived: 0,
  }), [
    "Save the rightful owner's authority declaration.",
    "Upload and verify the actual film master and poster artwork.",
    "Upload every required ownership and authorization document privately.",
  ]);
});

test("blocks receipt when the private ownership checklist is missing", () => {
  assert.ok(finishedFilmSubmissionBlockers({
    authorizationConfirmed: true, verifiedMasterAndPoster: true,
    ownershipEvidenceRequired: 0, ownershipEvidenceReceived: 0,
  }).some((item) => item.includes("checklist")));
});

test("blocks receipt while any required ownership document is missing", () => {
  assert.ok(finishedFilmSubmissionBlockers({
    authorizationConfirmed: true, verifiedMasterAndPoster: true,
    ownershipEvidenceRequired: 6, ownershipEvidenceReceived: 5,
  }).some((item) => item.includes("every required")));
});

test("allows receipt only when all pre-submit requirements are met", () => {
  assert.deepEqual(finishedFilmSubmissionBlockers({
    authorizationConfirmed: true, verifiedMasterAndPoster: true,
    ownershipEvidenceRequired: 6, ownershipEvidenceReceived: 6,
  }), []);
});

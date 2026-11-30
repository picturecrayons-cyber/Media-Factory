import assert from "node:assert/strict";
import test from "node:test";
import {
  canResubmitOwnerAdminSubmission,
  evaluateOwnerAdminSubmissionReadiness,
} from "./owner-admin-submission-policy.ts";

const ready = {
  titleStatus: "PREPARING",
  masterKey: "canonical/master",
  posterKey: "canonical/vertical-poster",
  masterAssetVerified: true,
  verticalPosterVerified: true,
  horizontalArtworkVerified: true,
  thumbnailVerified: true,
  activeStudioMembership: true,
};

test("allows a Creator or active Studio owner only when all four canonical package assets are verified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness(ready).eligible, true);
});

test("blocks submission when the canonical master does not match or is not verified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, masterAssetVerified: false }).eligible, false);
});

test("blocks submission when the canonical vertical poster is missing or unverified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, posterKey: null }).eligible, false);
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, verticalPosterVerified: false }).eligible, false);
});

test("blocks submission when horizontal artwork is missing or unverified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, horizontalArtworkVerified: false }).eligible, false);
});

test("blocks submission when thumbnail is missing or unverified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, thumbnailVerified: false }).eligible, false);
});

test("blocks Studio submission when active organization membership is absent", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, activeStudioMembership: false }).eligible, false);
});

test("blocks submission unless the title remains PREPARING", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, titleStatus: "QC_REVIEW" }).eligible, false);
});

test("prevents duplicate pending submissions but allows a first or correction resubmission", () => {
  assert.equal(canResubmitOwnerAdminSubmission(null), true);
  assert.equal(canResubmitOwnerAdminSubmission("DRAFT"), true);
  assert.equal(canResubmitOwnerAdminSubmission("NEEDS_CORRECTION"), true);
  assert.equal(canResubmitOwnerAdminSubmission("SUBMITTED"), false);
});

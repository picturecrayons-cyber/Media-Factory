import assert from "node:assert/strict";
import test from "node:test";
import {
  canResubmitOwnerAdminSubmission,
  canPerformOwnerLegalReview,
  evaluateOwnerAdminSubmissionReadiness,
  isOwnerSubmissionReviewer,
} from "./owner-admin-submission-policy.ts";

const ready = {
  titleStatus: "PREPARING",
  masterKey: "canonical/master",
  posterKey: "canonical/poster",
  masterAssetVerified: true,
  artworkAssetVerified: true,
  activeStudioMembership: true,
};

test("allows a Creator or active Studio owner only when canonical master and artwork are verified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness(ready).eligible, true);
});

test("blocks submission when the verified master does not match the canonical key", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, masterAssetVerified: false }).eligible, false);
});

test("blocks submission when canonical artwork is missing or unverified", () => {
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, posterKey: null }).eligible, false);
  assert.equal(evaluateOwnerAdminSubmissionReadiness({ ...ready, artworkAssetVerified: false }).eligible, false);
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

test("blocks a Super Admin who originally submitted the title", () => {
  assert.equal(isOwnerSubmissionReviewer({
    actorUserId: "user-1",
    submittedBy: "user-1",
    ownerUserId: "owner-2",
    activeStudioMembership: false,
  }), true);
});

test("blocks a Super Admin who is the individual title owner", () => {
  assert.equal(isOwnerSubmissionReviewer({
    actorUserId: "owner-1",
    submittedBy: "submitter-2",
    ownerUserId: "owner-1",
    activeStudioMembership: false,
  }), true);
});

test("blocks a Super Admin who is an active member of the owning Studio", () => {
  assert.equal(isOwnerSubmissionReviewer({
    actorUserId: "studio-member-1",
    submittedBy: "studio-member-2",
    ownerUserId: "studio-owner-1",
    activeStudioMembership: true,
  }), true);
});

test("allows an unrelated Super Admin to decide another owner's submission", () => {
  assert.equal(isOwnerSubmissionReviewer({
    actorUserId: "admin-1",
    submittedBy: "submitter-1",
    ownerUserId: "owner-1",
    activeStudioMembership: false,
  }), false);
});

test("Super Admin can perform Legal Review without a separate Legal Reviewer account", () => {
  assert.equal(canPerformOwnerLegalReview("super_admin"), true);
});

test("legacy Legal Reviewer role remains compatible and non-reviewer roles are denied", () => {
  assert.equal(canPerformOwnerLegalReview("legal_reviewer"), true);
  assert.equal(canPerformOwnerLegalReview("creator"), false);
  assert.equal(canPerformOwnerLegalReview(null), false);
});

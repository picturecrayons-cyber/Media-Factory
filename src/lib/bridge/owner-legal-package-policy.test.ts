import assert from "node:assert/strict";
import testCase from "node:test";
import {
  canClaimOwnerLegalPackage,
  canResubmitOwnerLegalPackage,
  canReviewOwnerLegalPackage,
  ownerLegalDecisionStatus,
} from "./owner-legal-package-policy.ts";

testCase("existing independent Creator claimant can work only on their own claim", () => {
  assert.equal(canClaimOwnerLegalPackage({
    accountType: "independent_creator", internalRole: null,
    actorUserId: "mathew", claimantUserId: "mathew", claimantOrganizationId: null,
  }), true);
});

testCase("unrelated Creator and Studio members cannot access another claimant package", () => {
  assert.equal(canClaimOwnerLegalPackage({
    accountType: "independent_creator", internalRole: null,
    actorUserId: "other", claimantUserId: "mathew", claimantOrganizationId: null,
  }), false);
  assert.equal(canClaimOwnerLegalPackage({
    accountType: "studio", internalRole: null,
    actorUserId: "studio", claimantUserId: "mathew", claimantOrganizationId: null,
  }), false);
});

testCase("internal roles cannot impersonate the claimant", () => {
  assert.equal(canClaimOwnerLegalPackage({
    accountType: "independent_creator", internalRole: "super_admin",
    actorUserId: "mathew", claimantUserId: "mathew", claimantOrganizationId: null,
  }), false);
});

testCase("only a distinct Legal Reviewer can decide a package", () => {
  const base = { internalRole: "legal_reviewer", actorUserId: "legal-1", claimantUserId: "mathew", submittedBy: "mathew" };
  assert.equal(canReviewOwnerLegalPackage(base), true);
  assert.equal(canReviewOwnerLegalPackage({ ...base, actorUserId: "mathew" }), false);
  assert.equal(canReviewOwnerLegalPackage({ ...base, submittedBy: "legal-1" }), false);
  assert.equal(canReviewOwnerLegalPackage({ ...base, internalRole: "super_admin" }), false);
  assert.equal(canReviewOwnerLegalPackage({ ...base, internalRole: "admin" }), false);
  assert.equal(canReviewOwnerLegalPackage({ ...base, internalRole: "qc_reviewer" }), false);
});

testCase("resubmission is allowed only for a correction-requested package", () => {
  assert.equal(canResubmitOwnerLegalPackage(null), true);
  assert.equal(canResubmitOwnerLegalPackage("LEGAL_CORRECTIONS_REQUIRED"), true);
  assert.equal(canResubmitOwnerLegalPackage("LEGAL_REVIEW_PENDING"), false);
  assert.equal(canResubmitOwnerLegalPackage("LEGAL_APPROVED"), false);
  assert.equal(canResubmitOwnerLegalPackage("LEGAL_REJECTED"), false);
});

testCase("Legal decisions map to isolated Legal states", () => {
  assert.equal(ownerLegalDecisionStatus("APPROVE"), "LEGAL_APPROVED");
  assert.equal(ownerLegalDecisionStatus("REQUEST_CORRECTIONS"), "LEGAL_CORRECTIONS_REQUIRED");
  assert.equal(ownerLegalDecisionStatus("REJECT"), "LEGAL_REJECTED");
});

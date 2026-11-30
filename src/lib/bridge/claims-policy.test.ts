import test from "node:test";
import assert from "node:assert/strict";
import {
  canSubmitIndependentClaim,
  canReviewIndependentClaim,
  canReadIndependentClaimEvidence,
  canReadIndependentClaimQueue,
  isClaimDecision,
  MAX_CLAIM_EVIDENCE_BYTES,
  MAX_CLAIM_EVIDENCE_FILES,
} from "./claims-policy.ts";

const actor = (accountType: "independent_creator" | "studio" | "buyer" | "investor", internalRole: "legal_reviewer" | "admin" | "super_admin" | null, emailVerified = true) => ({
  accountType, internalRole, emailVerified,
});

test("only verified Creator and Studio accounts without internal roles may submit claims", () => {
  assert.equal(canSubmitIndependentClaim(actor("independent_creator", null)), true);
  assert.equal(canSubmitIndependentClaim(actor("studio", null)), true);
  assert.equal(canSubmitIndependentClaim(actor("buyer", null)), false);
  assert.equal(canSubmitIndependentClaim(actor("investor", null)), false);
  assert.equal(canSubmitIndependentClaim(actor("independent_creator", "admin")), false);
  assert.equal(canSubmitIndependentClaim(actor("studio", null, false)), false);
});

test("Legal Reviewer may decide; Admin is read-only; all other roles are denied", () => {
  const reviewer = actor("independent_creator", "legal_reviewer");
  assert.equal(canReviewIndependentClaim(reviewer), true);
  assert.equal(canReadIndependentClaimQueue(reviewer), true);
  assert.equal(canReadIndependentClaimEvidence(reviewer), true);

  const admin = actor("independent_creator", "admin");
  assert.equal(canReviewIndependentClaim(admin), false);
  assert.equal(canReadIndependentClaimQueue(admin), true);
  assert.equal(canReadIndependentClaimEvidence(admin), true);

  for (const role of ["super_admin", null] as const) {
    const other = actor("independent_creator", role);
    assert.equal(canReviewIndependentClaim(other), false);
    assert.equal(canReadIndependentClaimQueue(other), false);
    assert.equal(canReadIndependentClaimEvidence(other), false);
  }
  for (const accountType of ["independent_creator", "studio", "buyer", "investor"] as const) {
    const publicActor = actor(accountType, null);
    assert.equal(canReviewIndependentClaim(publicActor), false);
    assert.equal(canReadIndependentClaimQueue(publicActor), false);
    assert.equal(canReadIndependentClaimEvidence(publicActor), false);
  }
});

test("claim decision values are allow-listed and reject caller-invented states", () => {
  assert.equal(isClaimDecision("APPROVED"), true);
  assert.equal(isClaimDecision("REJECTED"), true);
  assert.equal(isClaimDecision("OWNER_TRANSFERRED"), false);
  assert.equal(isClaimDecision("VALID_RIGHTS_GRANT"), false);
  assert.equal(isClaimDecision("PENDING"), false);
});

test("claim evidence upload limits are bounded", () => {
  assert.equal(MAX_CLAIM_EVIDENCE_FILES, 10);
  assert.equal(MAX_CLAIM_EVIDENCE_BYTES, 25 * 1024 * 1024);
});

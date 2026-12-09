import assert from "node:assert/strict";
import test from "node:test";
import { classifyOwnershipVerification } from "./title-ownership-verification.ts";

const verified = {
  profileExists: true,
  titleOwnerAccountType: "independent_creator",
  profileAccountType: "independent_creator",
  titleOwnerOrganizationId: null,
  profileOrganizationId: null,
  activeOwnerMembership: false,
  identityVerified: true,
  legalCaseStatus: "APPROVED",
  evidenceSubmitted: true,
  reviewed: true,
};

test("marks ownership VERIFIED only with matched identity and approved reviewed evidence", () => {
  assert.equal(classifyOwnershipVerification(verified).status, "VERIFIED");
});

test("does not treat submitted but pending evidence as verified", () => {
  const result = classifyOwnershipVerification({ ...verified, legalCaseStatus: "PENDING", reviewed: false });
  assert.equal(result.status, "PENDING");
  assert.equal(result.legalEvidenceStatus, "PENDING_REVIEW");
});

test("flags an owner/profile mismatch as action required", () => {
  const result = classifyOwnershipVerification({ ...verified, profileAccountType: "studio" });
  assert.equal(result.status, "ACTION_REQUIRED");
  assert.equal(result.mappingStatus, "MISMATCH");
});

test("requires a verified identity link independently of a legal approval", () => {
  const result = classifyOwnershipVerification({ ...verified, identityVerified: false });
  assert.equal(result.status, "PENDING");
  assert.equal(result.mappingStatus, "NOT_VERIFIED");
});

test("does not infer ownership verification when no legal case exists", () => {
  const result = classifyOwnershipVerification({ ...verified, legalCaseStatus: null, evidenceSubmitted: false, reviewed: false });
  assert.equal(result.status, "NOT_VERIFIED");
  assert.equal(result.legalEvidenceStatus, "NOT_SUBMITTED");
});

test("preserves action-required legal review status", () => {
  const result = classifyOwnershipVerification({ ...verified, legalCaseStatus: "ACTION_REQUIRED" });
  assert.equal(result.status, "ACTION_REQUIRED");
  assert.equal(result.legalEvidenceStatus, "ACTION_REQUIRED");
});

test("does not treat an empty evidence array as submitted evidence even when the case says APPROVED", () => {
  const result = classifyOwnershipVerification({
    ...verified,
    legalCaseStatus: "APPROVED",
    evidenceSubmitted: false,
    reviewed: true,
  });
  assert.equal(result.status, "PENDING");
  assert.equal(result.legalEvidenceStatus, "PENDING_REVIEW");
});

test("maps a completed REJECTED legal review to ACTION_REQUIRED", () => {
  const result = classifyOwnershipVerification({ ...verified, legalCaseStatus: "REJECTED" });
  assert.equal(result.status, "ACTION_REQUIRED");
  assert.equal(result.legalEvidenceStatus, "ACTION_REQUIRED");
});

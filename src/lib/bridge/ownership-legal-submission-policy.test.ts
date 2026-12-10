import assert from "node:assert/strict";
import testCase from "node:test";
import {
  canEditOwnershipLegalClaim,
  canInitiateExistingTitleClaim,
  canDecideOwnershipLegalPackage,
  canDecideOwnershipLegalIntake,
  canReadOwnershipLegalEvidence,
} from "./ownership-legal-submission-policy.ts";

testCase("Mathew's existing DRAFT ownership claim can be edited while the title is in RIGHTS_REVIEW", () => {
  assert.equal(canEditOwnershipLegalClaim({
    submissionStatus: "DRAFT",
    legalStatus: null,
    intakeStatus: null,
  }), true);
});

testCase("Super Admin intake correction request reopens the claimant draft without changing canonical ownership", () => {
  assert.equal(canEditOwnershipLegalClaim({
    submissionStatus: "DRAFT",
    legalStatus: "SUBMITTED",
    intakeStatus: "CORRECTIONS_REQUESTED",
  }), true);
});

testCase("Independent Legal correction request reopens a new package version", () => {
  assert.equal(canEditOwnershipLegalClaim({
    submissionStatus: "DRAFT",
    legalStatus: "CORRECTIONS_REQUESTED",
    intakeStatus: "ACCEPTED_INTAKE",
  }), true);
});

testCase("Pending, final, rejected and non-claim submissions remain locked", () => {
  for (const legalStatus of ["SUBMITTED", "UNDER_LEGAL_REVIEW", "APPROVED", "REJECTED"]) {
    assert.equal(canEditOwnershipLegalClaim({
      submissionStatus: "DRAFT",
      legalStatus,
      intakeStatus: "ACCEPTED_INTAKE",
    }), false);
  }
  assert.equal(canEditOwnershipLegalClaim({
    submissionStatus: "DRAFT",
    legalStatus: null,
    intakeStatus: "REJECTED",
  }), false);
  assert.equal(canEditOwnershipLegalClaim({
    submissionStatus: "SUBMITTED",
    legalStatus: null,
    intakeStatus: null,
  }), false);
});

testCase("verified Creator and Studio accounts can initiate claims only against titles they do not own", () => {
  assert.equal(canInitiateExistingTitleClaim({
    actorRole: null, accountType: "independent_creator", actorUserId: "mathew", canonicalOwnerUserId: "other",
  }), true);
  assert.equal(canInitiateExistingTitleClaim({
    actorRole: null, accountType: "studio", actorUserId: "studio-user", canonicalOwnerUserId: "other",
  }), true);
  assert.equal(canInitiateExistingTitleClaim({
    actorRole: null, accountType: "independent_creator", actorUserId: "mathew", canonicalOwnerUserId: "mathew",
  }), false);
  assert.equal(canInitiateExistingTitleClaim({
    actorRole: "super_admin", accountType: "independent_creator", actorUserId: "mathew", canonicalOwnerUserId: "other",
  }), false);
  assert.equal(canInitiateExistingTitleClaim({
    actorRole: null, accountType: "studio", actorUserId: "studio-user", canonicalOwnerUserId: "other",
    actorOrganizationId: "org-1", canonicalOwnerOrganizationId: "org-1",
  }), false);
});

testCase("only an independent Legal Reviewer may decide and cannot review their own claim", () => {
  assert.equal(canDecideOwnershipLegalPackage({
    actorRole: "legal_reviewer", actorUserId: "legal-1", claimantUserId: "mathew",
  }), true);
  assert.equal(canDecideOwnershipLegalPackage({
    actorRole: "legal_reviewer", actorUserId: "mathew", claimantUserId: "mathew",
  }), false);
  assert.equal(canDecideOwnershipLegalPackage({
    actorRole: "super_admin", actorUserId: "admin-1", claimantUserId: "mathew",
  }), false);
});

testCase("only a distinct Super Admin may decide intake", () => {
  assert.equal(canDecideOwnershipLegalIntake({
    actorRole: "super_admin", actorUserId: "admin-1", claimantUserId: "mathew",
  }), true);
  assert.equal(canDecideOwnershipLegalIntake({
    actorRole: "super_admin", actorUserId: "mathew", claimantUserId: "mathew",
  }), false);
  assert.equal(canDecideOwnershipLegalIntake({
    actorRole: "legal_reviewer", actorUserId: "legal-1", claimantUserId: "mathew",
  }), false);
});

testCase("only Legal Reviewer and Super Admin can inspect confidential ownership evidence", () => {
  assert.equal(canReadOwnershipLegalEvidence("legal_reviewer"), true);
  assert.equal(canReadOwnershipLegalEvidence("super_admin"), true);
  for (const role of ["admin","qc_reviewer","finance","viewer",null]) {
    assert.equal(canReadOwnershipLegalEvidence(role), false);
  }
});

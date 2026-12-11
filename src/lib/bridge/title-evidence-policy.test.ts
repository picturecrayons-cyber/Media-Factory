import assert from "node:assert/strict";
import test from "node:test";
import { canInspectTitleEvidence, canReviewTitleEvidence, hasIndependentLegalEvidence, isTitleEvidenceChecklistReady, requiredProfileRole } from "./title-evidence-policy.ts";

const creator = { userId: "creator", internalRole: null };
const legal = { userId: "legal-1", internalRole: "legal_reviewer" };
const qc = { userId: "qc-1", internalRole: "qc_reviewer" };
const admin = { userId: "admin-1", internalRole: "admin" };
const superAdmin = { userId: "root-1", internalRole: "super_admin" };
const ownerOrg = "org-owner";
const independentOrg = "org-independent";

test("maps evidence disciplines to distinct internal reviewer roles", () => {
  assert.equal(requiredProfileRole("LEGAL"), "legal_reviewer");
  assert.equal(requiredProfileRole("RIGHTS"), "legal_reviewer");
  assert.equal(requiredProfileRole("QC"), "qc_reviewer");
  assert.equal(requiredProfileRole("DISTRIBUTION"), "admin");
});

test("Creator/Studio owner identities cannot inspect private evidence", () => {
  assert.equal(canInspectTitleEvidence({ actor: creator, reviewerRole: "LEGAL", assigned: true }), false);
});

test("reviewers can inspect only an assigned title and matching discipline", () => {
  assert.equal(canInspectTitleEvidence({ actor: legal, reviewerRole: "LEGAL", assigned: true }), true);
  assert.equal(canInspectTitleEvidence({ actor: legal, reviewerRole: "QC", assigned: true }), false);
  assert.equal(canInspectTitleEvidence({ actor: qc, reviewerRole: "QC", assigned: false }), false);
  assert.equal(canInspectTitleEvidence({ actor: admin, reviewerRole: "LEGAL", assigned: true }), false);
  assert.equal(canInspectTitleEvidence({ actor: superAdmin, reviewerRole: "QC", assigned: true }), false);
  assert.equal(canInspectTitleEvidence({ actor: admin, reviewerRole: "DISTRIBUTION", assigned: true }), true);
});

test("Internal Admin and Super Admin cannot inspect private legal or QC evidence", () => {
  assert.equal(canInspectTitleEvidence({ actor: admin, reviewerRole: "LEGAL", assigned: false }), false);
  assert.equal(canInspectTitleEvidence({ actor: superAdmin, reviewerRole: "QC", assigned: false }), false);
  assert.equal(canReviewTitleEvidence({ actor: admin, reviewerRole: "LEGAL", assigned: true, ownerUserId: "creator", uploadedBy: "creator", ownerOrganizationId: ownerOrg, reviewerOrganizationId: independentOrg, organizationConflictChecked: true }), false);
  assert.equal(canReviewTitleEvidence({ actor: superAdmin, reviewerRole: "QC", assigned: true, ownerUserId: "creator", uploadedBy: "creator" }), false);
});

test("review actions require the assigned role and forbid self-review", () => {
  const independentLegal = { actor: legal, reviewerRole: "LEGAL" as const, assigned: true, ownerUserId: "creator", uploadedBy: "creator", ownerOrganizationId: ownerOrg, reviewerOrganizationId: independentOrg, organizationConflictChecked: true };
  assert.equal(canReviewTitleEvidence({ ...independentLegal, assigned: false }), false);
  assert.equal(canReviewTitleEvidence({ ...independentLegal, ownerUserId: "legal-1" }), false);
  assert.equal(canReviewTitleEvidence({ ...independentLegal, uploadedBy: "legal-1" }), false);
  assert.equal(canReviewTitleEvidence(independentLegal), true);
});

test("Legal reviewer from the title owner's organization is conflicted and cannot decide", () => {
  assert.equal(canReviewTitleEvidence({
    actor: legal, reviewerRole: "LEGAL", assigned: true, ownerUserId: "creator", uploadedBy: "creator",
    ownerOrganizationId: ownerOrg, reviewerOrganizationId: ownerOrg, organizationConflictChecked: true,
  }), false);
});

test("Legal reviewer cannot decide if organization independence has not been checked", () => {
  assert.equal(canReviewTitleEvidence({
    actor: legal, reviewerRole: "LEGAL", assigned: true, ownerUserId: "creator", uploadedBy: "creator",
    ownerOrganizationId: ownerOrg, reviewerOrganizationId: null, organizationConflictChecked: false,
  }), false);
  assert.equal(canReviewTitleEvidence({
    actor: legal, reviewerRole: "LEGAL", assigned: true, ownerUserId: "creator", uploadedBy: "creator",
  }), false);
});

test("QC reviewer cannot approve Legal evidence and Legal reviewer cannot approve QC evidence", () => {
  assert.equal(canReviewTitleEvidence({ actor: qc, reviewerRole: "LEGAL", assigned: true, ownerUserId: "creator", uploadedBy: "creator", organizationConflictChecked: true }), false);
  assert.equal(canReviewTitleEvidence({ actor: legal, reviewerRole: "QC", assigned: true, ownerUserId: "creator", uploadedBy: "creator" }), false);
});

test("Loop evidence gate fails closed until every title requirement is VERIFIED", () => {
  assert.equal(isTitleEvidenceChecklistReady(0, 0), false);
  assert.equal(isTitleEvidenceChecklistReady(4, 3), false);
  assert.equal(isTitleEvidenceChecklistReady(4, 4), true);
  assert.equal(isTitleEvidenceChecklistReady(4, 5), false);
});

test("final rights approval requires independently accepted ownership and executed agreement evidence", () => {
  assert.equal(hasIndependentLegalEvidence({ ownership_accepted: false, agreement_accepted: false }), false);
  assert.equal(hasIndependentLegalEvidence({ ownership_accepted: true, agreement_accepted: false }), false);
  assert.equal(hasIndependentLegalEvidence({ ownership_accepted: false, agreement_accepted: true }), false);
  assert.equal(hasIndependentLegalEvidence({ ownership_accepted: true, agreement_accepted: true }), true);
});

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { canInspectTitleEvidence, canReviewTitleEvidence, isTitleEvidenceChecklistReady, requiredProfileRole } from "./title-evidence-policy.ts";

const titleEvidenceSource = readFileSync(new URL("./title-evidence.ts", import.meta.url), "utf8");

const buyer = { userId: "buyer", internalRole: null };
const investor = { userId: "investor", internalRole: null };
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

test("review actions require assignment, identity separation and organization independence", () => {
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

test("Legal reviewer cannot decide when organization independence has not been checked", () => {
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


test("Koodal has a separate evidence checklist without inferred ownership, language or territory", () => {
  const start = titleEvidenceSource.indexOf("  koodal: [");
  assert.ok(start >= 0, "Koodal checklist template must exist independently");
  const end = titleEvidenceSource.indexOf("\n  ],", start);
  assert.ok(end > start);
  const koodal = titleEvidenceSource.slice(start, end);
  assert.match(koodal, /TITLE_SPECIFIC_TVOD_SCOPE/);
  assert.doesNotMatch(koodal, /Malayalam|Telugu|New Darsan|Jananam|Pranayam/);
  assert.match(titleEvidenceSource, /slug\.includes\(key\)/);
});

test("Buyer and Investor identities cannot inspect private title evidence", () => {
  for (const actor of [buyer, investor]) {
    for (const reviewerRole of ["LEGAL", "RIGHTS", "QC", "DISTRIBUTION"] as const) {
      assert.equal(canInspectTitleEvidence({ actor, reviewerRole, assigned: true }), false);
    }
  }
});

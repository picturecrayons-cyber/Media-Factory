import assert from "node:assert/strict";
import test from "node:test";
import { canInspectTitleEvidence, canReviewTitleEvidence, requiredProfileRole } from "./title-evidence-policy.ts";

const owner = { userId: "owner", internalRole: null };
const legal = { userId: "legal-reviewer", internalRole: "legal_reviewer" };
const qc = { userId: "qc-reviewer", internalRole: "qc_reviewer" };
const admin = { userId: "admin", internalRole: "admin" };

test("maps each evidence discipline to its required independent staff role", () => {
  assert.equal(requiredProfileRole("LEGAL"), "legal_reviewer");
  assert.equal(requiredProfileRole("RIGHTS"), "legal_reviewer");
  assert.equal(requiredProfileRole("QC"), "qc_reviewer");
  assert.equal(requiredProfileRole("DISTRIBUTION"), "admin");
});

test("owners cannot inspect submitted legal evidence even when they own the title", () => {
  assert.equal(canInspectTitleEvidence({ actor: owner, reviewerRole: "LEGAL", assigned: true }), false);
});

test("reviewers need an active title-and-discipline assignment", () => {
  assert.equal(canInspectTitleEvidence({ actor: legal, reviewerRole: "LEGAL", assigned: false }), false);
  assert.equal(canInspectTitleEvidence({ actor: legal, reviewerRole: "LEGAL", assigned: true }), true);
  assert.equal(canInspectTitleEvidence({ actor: legal, reviewerRole: "QC", assigned: true }), false);
});

test("Admin can inspect but cannot review without the assigned matching role", () => {
  assert.equal(canInspectTitleEvidence({ actor: admin, reviewerRole: "LEGAL", assigned: false }), true);
  assert.equal(canReviewTitleEvidence({
    actor: admin, reviewerRole: "LEGAL", assigned: true, ownerUserId: "owner", uploadedBy: "owner",
  }), false);
});

test("reviewer cannot review their own title or their own upload", () => {
  assert.equal(canReviewTitleEvidence({
    actor: legal, reviewerRole: "LEGAL", assigned: true, ownerUserId: "legal-reviewer", uploadedBy: "creator",
  }), false);
  assert.equal(canReviewTitleEvidence({
    actor: legal, reviewerRole: "LEGAL", assigned: true, ownerUserId: "creator", uploadedBy: "legal-reviewer",
  }), false);
});

test("QC review is independent from Legal review", () => {
  assert.equal(canReviewTitleEvidence({
    actor: legal, reviewerRole: "QC", assigned: true, ownerUserId: "creator", uploadedBy: "creator",
  }), false);
  assert.equal(canReviewTitleEvidence({
    actor: qc, reviewerRole: "QC", assigned: true, ownerUserId: "creator", uploadedBy: "creator",
  }), true);
});

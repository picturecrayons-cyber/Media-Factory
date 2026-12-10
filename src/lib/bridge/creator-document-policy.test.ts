import assert from "node:assert/strict";
import test from "node:test";
import { canDownloadCreatorDocument, canReadLinkedTitleEvidence } from "./creator-document-policy.ts";

test("Internal Admin, Legal Reviewer and Super Admin can inspect linked legal evidence", () => {
  for (const internalRole of ["admin", "legal_reviewer", "super_admin"]) {
    assert.equal(canReadLinkedTitleEvidence({ emailVerified: true, internalRole }), true);
  }
});

test("unverified and non-reviewer roles cannot inspect linked legal evidence", () => {
  for (const internalRole of ["viewer", "qc_reviewer", "finance", null]) {
    assert.equal(canReadLinkedTitleEvidence({ emailVerified: true, internalRole }), false);
  }
  assert.equal(canReadLinkedTitleEvidence({ emailVerified: false, internalRole: "admin" }), false);
});

test("generic document downloads remain owner-only; internal roles use the legal evidence route", () => {
  const doc = {
    owner_user_id: "creator-1",
    owner_account_type: "independent_creator",
    owner_organization_id: null,
  };
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "creator-1", accountType: "independent_creator", internalRole: null,
  }, doc), true);
  for (const internalRole of ["admin", "legal_reviewer", "super_admin"]) {
    assert.equal(canDownloadCreatorDocument({
      emailVerified: true, userId: "reviewer-1", accountType: "independent_creator", internalRole,
    }, doc), false);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  canRequestTitleOwnerTransfer,
  canReviewTitleOwnerTransfer,
  canExecuteTitleOwnerTransfer,
} from "./title-owner-transfer-policy.ts";

const titleId = "cb8c141dc72d727a53a4f35d8851e100";
const baseRequest = {
  actor: { userId: "studio-owner", role: null, accountType: "studio", organizationId: "org-1" },
  titleId,
  expectedSourceUserId: "studio-owner",
  destinationUserId: "streamvista",
  currentOwnerUserId: "studio-owner",
  currentOwnerAccountType: "studio",
  currentOwnerOrganizationId: "org-1",
  destinationAccountType: "independent_creator",
  destinationInternalRole: null,
  destinationEmailVerified: true,
  activeHold: false,
};

test("valid source Studio owner may request an in-scope transfer to verified Independent Creator", () => {
  assert.deepEqual(canRequestTitleOwnerTransfer(baseRequest), { allowed: true, reason: null });
});

test("rejects a source account that does not match the canonical title owner", () => {
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    currentOwnerUserId: "global-admin",
  }).reason, "SOURCE_OWNER_MISMATCH");
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    expectedSourceUserId: "global-admin",
  }).reason, "SOURCE_ACCOUNT_NOT_REQUESTED_SOURCE");
});

test("rejects stale owner account type and missing Studio organization scope", () => {
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    currentOwnerAccountType: "independent_creator",
  }).reason, "SOURCE_ACCOUNT_TYPE_MISMATCH");
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    currentOwnerOrganizationId: null,
  }).reason, "SOURCE_ORGANIZATION_MISMATCH");
});

test("rejects Malayalakkara while its explicit chain-of-title hold is active", () => {
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    titleId: "858f0ec5a11bc9acd2e9c20266541a3a",
    activeHold: true,
  }).reason, "ACTIVE_OWNERSHIP_HOLD");
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    titleId: "858f0ec5a11bc9acd2e9c20266541a3a",
    actor: { userId: "global-admin", role: "super_admin", accountType: "independent_creator" },
    expectedSourceUserId: "global-admin",
    currentOwnerUserId: "global-admin",
    currentOwnerAccountType: "independent_creator",
    currentOwnerOrganizationId: null,
    destinationUserId: "streamvista",
  }).allowed, true);
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    actor: { userId: "studio-owner", role: "super_admin", accountType: "studio", organizationId: "org-1" },
  }).reason, "INTERNAL_STAFF_CANNOT_REQUEST_AS_OWNER");
});

test("rejects titles outside the three-title scope and unverified/wrong destination accounts", () => {
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    titleId: "not-in-scope",
  }).reason, "TITLE_OUT_OF_SCOPE");
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    destinationEmailVerified: false,
  }).reason, "INVALID_DESTINATION_ACCOUNT");
  assert.equal(canRequestTitleOwnerTransfer({
    ...baseRequest,
    destinationInternalRole: "super_admin",
  }).reason, "INVALID_DESTINATION_ACCOUNT");
});

test("only an assigned, independent Legal Reviewer without any party conflict may approve", () => {
  const allowed = {
    actorRole: "legal_reviewer",
    actorUserId: "legal-1",
    requestedBy: "requester-1",
    sourceOwnerUserId: "source-1",
    destinationUserId: "destination-1",
    evidenceParties: ["document-uploader", "document-confirmer"],
    assignedToTitle: true,
  };
  assert.equal(canReviewTitleOwnerTransfer(allowed), true);
  for (const conflictedUser of ["requester-1", "source-1", "destination-1", "document-uploader", "document-confirmer"]) {
    assert.equal(canReviewTitleOwnerTransfer({ ...allowed, actorUserId: conflictedUser }), false);
  }
  assert.equal(canReviewTitleOwnerTransfer({ ...allowed, actorRole: "super_admin" }), false);
  assert.equal(canReviewTitleOwnerTransfer({ ...allowed, assignedToTitle: false }), false);
});

test("only a distinct Super Admin may execute after Legal approval", () => {
  const allowed = {
    actorRole: "super_admin",
    actorUserId: "admin-2",
    requestedBy: "requester-1",
    sourceOwnerUserId: "source-1",
    destinationUserId: "destination-1",
    legalReviewerUserId: "legal-1",
  };
  assert.equal(canExecuteTitleOwnerTransfer(allowed), true);
  for (const conflictedUser of ["requester-1", "source-1", "destination-1", "legal-1"]) {
    assert.equal(canExecuteTitleOwnerTransfer({ ...allowed, actorUserId: conflictedUser }), false);
  }
  assert.equal(canExecuteTitleOwnerTransfer({ ...allowed, actorRole: "admin" }), false);
});

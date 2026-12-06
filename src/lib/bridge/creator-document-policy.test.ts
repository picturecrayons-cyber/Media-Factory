import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  canDownloadCreatorDocument,
  canReadLinkedTitleEvidence,
  sameOwner,
} from "./creator-document-policy.ts";
import {
  canResubmitOwnerAdminSubmission,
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


test("linked legal evidence metadata is visible only to verified Legal Reviewer and Super Admin", () => {
  assert.equal(canReadLinkedTitleEvidence({ emailVerified: true, internalRole: "legal_reviewer" }), true);
  assert.equal(canReadLinkedTitleEvidence({ emailVerified: true, internalRole: "super_admin" }), true);
  for (const internalRole of ["admin", "viewer", "qc_reviewer", "finance"]) {
    assert.equal(canReadLinkedTitleEvidence({ emailVerified: true, internalRole }), false);
  }
  assert.equal(canReadLinkedTitleEvidence({ emailVerified: false, internalRole: "legal_reviewer" }), false);
  assert.equal(canReadLinkedTitleEvidence({ emailVerified: true, internalRole: null }), false);
});

test("Creator and Studio users can download only their own documents, never another owner's legal evidence", () => {
  const doc = {
    owner_user_id: "creator-1",
    owner_account_type: "independent_creator",
    owner_organization_id: null,
  };
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "creator-1", accountType: "independent_creator",
    internalRole: null,
  }, doc), true);
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "creator-2", accountType: "independent_creator",
    internalRole: null,
  }, doc), false);
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "creator-1", accountType: "independent_creator",
    internalRole: "admin",
  }, doc), false);
});

test("Studio organization evidence is reusable by active members of the same organization only", () => {
  const document = {
    owner_user_id: "studio-uploader",
    owner_account_type: "studio",
    owner_organization_id: "studio-org-1",
  };
  assert.equal(sameOwner({
    userId: "studio-member-2",
    accountType: "studio",
    organizationId: "studio-org-1",
  }, document), true);
  assert.equal(sameOwner({
    userId: "other-studio-member",
    accountType: "studio",
    organizationId: "studio-org-2",
  }, document), false);
  assert.equal(sameOwner({
    userId: "creator-1",
    accountType: "independent_creator",
  }, document), false);
});

test("internal roles must use the linked reviewer route; role alone never authorizes an unlinked document download", () => {
  const doc = {
    owner_user_id: "creator-1",
    owner_account_type: "independent_creator",
    owner_organization_id: null,
  };
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "legal-1", accountType: "independent_creator",
    internalRole: "legal_reviewer",
  }, doc), false);
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "admin-1", accountType: "independent_creator",
    internalRole: "admin",
  }, doc), false);
});

test("internal non-reviewer roles cannot download creator legal documents", () => {
  const doc = {
    owner_user_id: "creator-1",
    owner_account_type: "independent_creator",
    owner_organization_id: null,
  };
  assert.equal(canDownloadCreatorDocument({
    emailVerified: true, userId: "admin-1", accountType: "independent_creator",
    internalRole: "admin",
  }, doc), false);
});


test("Studio Document Vault query explicitly types its nullable organization scope", () => {
  const source = readFileSync(new URL("./creator-documents.ts", import.meta.url), "utf8");
  assert.match(source, /owner_organization_id=\$\{actor\.organizationId \?\? null\}[\s\S]*\$\{actor\.organizationId \?\? null\}::text is not null/);
});

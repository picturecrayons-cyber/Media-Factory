import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canManageTitleLegalEvidence, canReviewTitleLegalEvidence } from "./title-legal-evidence-policy.ts";
import type { Actor } from "./rbac.ts";

const actor = (internalRole: Actor["internalRole"], emailVerified = true): Actor => ({
  userId: "reviewer",
  emailVerified,
  accountType: "independent_creator",
  internalRole,
});

describe("grant-bound legal evidence review access", () => {
  it("allows verified Legal Reviewers and Super Admins", () => {
    assert.equal(canReviewTitleLegalEvidence(actor("legal_reviewer")), true);
    assert.equal(canReviewTitleLegalEvidence(actor("super_admin")), true);
  });

  it("denies unverified reviewers and other staff roles", () => {
    assert.equal(canReviewTitleLegalEvidence(actor("super_admin", false)), false);
    assert.equal(canReviewTitleLegalEvidence(actor("legal_reviewer", false)), false);
    assert.equal(canReviewTitleLegalEvidence(actor("admin")), false);
    assert.equal(canReviewTitleLegalEvidence(actor("viewer")), false);
    assert.equal(canReviewTitleLegalEvidence(actor(null)), false);
  });
});

describe("Studio owner rights-reference submission access", () => {
  const title = {
    ownerUserId: "studio-owner",
    ownerAccountType: "studio" as const,
    ownerOrganizationId: "studio-org",
    status: "RIGHTS_REVIEW" as const,
  };

  it("allows a verified Studio owner to submit evidence for their own title", () => {
    assert.equal(canManageTitleLegalEvidence({
      userId: "studio-owner",
      emailVerified: true,
      accountType: "studio",
      internalRole: null,
    }, title), true);
  });

  it("denies another Studio account and unverified owner", () => {
    assert.equal(canManageTitleLegalEvidence({
      userId: "other-studio",
      emailVerified: true,
      accountType: "studio",
      internalRole: null,
    }, title), false);
    assert.equal(canManageTitleLegalEvidence({
      userId: "studio-owner",
      emailVerified: false,
      accountType: "studio",
      internalRole: null,
    }, title), false);
  });
});

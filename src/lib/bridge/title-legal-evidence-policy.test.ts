import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canReviewTitleLegalEvidence } from "./title-legal-evidence-policy.ts";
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

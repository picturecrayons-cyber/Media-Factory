import assert from "node:assert/strict";
import test from "node:test";
import { canReviewOwnershipClaim, canReadOwnershipClaimAsClaimant, canSubmitOwnershipClaim } from "./ownership-claims-policy.ts";

const creator = { userId: "creator-1", emailVerified: true, accountType: "independent_creator" as const, internalRole: null };
const studio = { ...creator, userId: "studio-1", accountType: "studio" as const };
const buyer = { ...creator, userId: "buyer-1", accountType: "buyer" as const };
const legal = { ...creator, userId: "legal-1", internalRole: "legal_reviewer" as const };
const admin = { ...creator, userId: "admin-1", internalRole: "admin" as const };
const superAdmin = { ...creator, userId: "root-1", internalRole: "super_admin" as const };

test("only a verified independent Creator without an internal role can submit an ownership claim", () => {
  assert.equal(canSubmitOwnershipClaim(creator), true);
  assert.equal(canSubmitOwnershipClaim({ ...creator, emailVerified: false }), false);
  assert.equal(canSubmitOwnershipClaim(studio), false);
  assert.equal(canSubmitOwnershipClaim(buyer), false);
  assert.equal(canSubmitOwnershipClaim({ ...creator, internalRole: "viewer" as const }), false);
});

test("claimant can read only their own claim status", () => {
  assert.equal(canReadOwnershipClaimAsClaimant(creator, "creator-1"), true);
  assert.equal(canReadOwnershipClaimAsClaimant(creator, "other-creator"), false);
  assert.equal(canReadOwnershipClaimAsClaimant(studio, "studio-1"), false);
});

test("only Legal Reviewer and Super Admin can inspect and decide claims", () => {
  assert.equal(canReviewOwnershipClaim(legal), true);
  assert.equal(canReviewOwnershipClaim(superAdmin), true);
  assert.equal(canReviewOwnershipClaim(admin), false);
  assert.equal(canReviewOwnershipClaim(creator), false);
  assert.equal(canReviewOwnershipClaim(studio), false);
  assert.equal(canReviewOwnershipClaim(buyer), false);
});

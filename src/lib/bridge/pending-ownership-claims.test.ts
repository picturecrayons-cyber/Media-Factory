import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canReadOwnPendingOwnershipClaims,
  mapPendingOwnershipClaim,
} from "./pending-ownership-claims.ts";
import type { Actor } from "./rbac.ts";

const makeActor = (
  accountType: Actor["accountType"],
  internalRole: Actor["internalRole"] = null,
  emailVerified = true,
): Actor => ({
  userId: "claimant-a",
  accountType,
  internalRole,
  emailVerified,
});

describe("claimant-scoped pending ownership claim access", () => {
  it("allows verified Creator and Studio account sessions", () => {
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("independent_creator")), true);
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("studio")), true);
  });

  it("denies Buyer, Investor, internal staff and unverified sessions", () => {
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("buyer")), false);
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("investor")), false);
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("studio", "admin")), false);
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("studio", "super_admin")), false);
    assert.equal(canReadOwnPendingOwnershipClaims(makeActor("independent_creator", null, false)), false);
  });

  it("returns only safe claim fields and never promotes a claim to ownership", () => {
    const claim = mapPendingOwnershipClaim({
      claim_id: "claim-1",
      title_id: "title-1",
      title_name: "Malayalakkara Residency",
      title_name_ml: null,
      submission_status: "DRAFT",
      evidence_status: "PENDING_VERIFICATION",
      submitted_at: new Date("2026-11-30T08:00:00.000Z"),
    });
    assert.deepEqual(claim, {
      claimId: "claim-1",
      titleId: "title-1",
      titleName: "Malayalakkara Residency",
      titleNameMl: null,
      claimStatus: "DRAFT",
      evidenceStatus: "PENDING_VERIFICATION",
      nextAction: "SUBMIT_OWNERSHIP_EVIDENCE",
      submittedAt: "2026-11-30T08:00:00.000Z",
    });
    assert.equal("ownerUserId" in claim, false);
    assert.equal("legalCase" in claim, false);
    assert.equal("evidenceReferences" in claim, false);
  });

  it("directs submitted evidence to independent review", () => {
    const claim = mapPendingOwnershipClaim({
      claim_id: "claim-2",
      title_id: "title-2",
      title_name: "Example Film",
      title_name_ml: null,
      submission_status: "SUBMITTED",
      evidence_status: "SUBMITTED",
      submitted_at: null,
    });
    assert.equal(claim.nextAction, "AWAITING_LEGAL_REVIEW");
    assert.equal(claim.submittedAt, null);
  });
});

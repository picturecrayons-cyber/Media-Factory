import assert from "node:assert/strict";
import test from "node:test";
import { isBlockedDistributionCandidate } from "./distribution-queue-policy.ts";

test("shows unprepared titles without a publication record in the Blocked queue", () => {
  assert.equal(isBlockedDistributionCandidate({ ready: false, publication: null }), true);
});

test("shows pending and draft publication records in the Blocked queue", () => {
  assert.equal(isBlockedDistributionCandidate({ ready: false, publication: { authorizationStatus: "PENDING" } }), true);
  assert.equal(isBlockedDistributionCandidate({ ready: false, publication: { authorizationStatus: "DRAFT" } }), true);
});

test("does not mix completed or operational publication states into Blocked", () => {
  for (const authorizationStatus of ["AUTHORIZED", "LIVE", "SUSPENDED", "EXPIRED", "REVOKED", "FAILED"]) {
    assert.equal(isBlockedDistributionCandidate({ ready: false, publication: { authorizationStatus } }), false);
  }
});

test("does not classify a ready title as blocked", () => {
  assert.equal(isBlockedDistributionCandidate({ ready: true, publication: null }), false);
  assert.equal(isBlockedDistributionCandidate({ ready: true, publication: { authorizationStatus: "PENDING" } }), false);
});

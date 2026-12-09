import assert from "node:assert/strict";
import test from "node:test";
import { canTransitionDistributionDiscovery } from "./distribution-discovery-policy.ts";

test("distribution discovery follows the review-only lifecycle", () => {
  assert.equal(canTransitionDistributionDiscovery("SUBMITTED", "UNDER_REVIEW"), true);
  assert.equal(canTransitionDistributionDiscovery("UNDER_REVIEW", "DISCUSSION"), true);
  assert.equal(canTransitionDistributionDiscovery("NEEDS_INFORMATION", "UNDER_REVIEW"), true);
  assert.equal(canTransitionDistributionDiscovery("DECLINED", "UNDER_REVIEW"), false);
  assert.equal(canTransitionDistributionDiscovery("CLOSED", "DISCUSSION"), false);
});

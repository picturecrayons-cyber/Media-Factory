import test from "node:test";
import assert from "node:assert/strict";
import { canMapToBuyers, creatorStatusLabel, buyerConceptView, decisionToStatus } from "./story-buyer-mapping-logic.ts";
test("only shortlisted concepts map to buyers", () => {
  assert.equal(canMapToBuyers("PENDING"), false);
  assert.equal(canMapToBuyers("REJECTED"), false);
  assert.equal(canMapToBuyers("APPROVED"), true);
});
test("decisions map to existing curation states", () => {
  assert.equal(decisionToStatus("shortlist"), "APPROVED");
  assert.equal(decisionToStatus("reject"), "REJECTED");
  assert.equal(decisionToStatus("request_info"), "UNDER_REVIEW");
});
test("creator status progression", () => {
  assert.equal(creatorStatusLabel("PENDING", 0, 0, false), "Submitted");
  assert.equal(creatorStatusLabel("APPROVED", 0, 0, false), "Shortlisted");
  assert.equal(creatorStatusLabel("INTRODUCED_TO_BUYERS", 2, 0, false), "Mapped to buyers");
  assert.equal(creatorStatusLabel("INTRODUCED_TO_BUYERS", 2, 1, false), "Buyer interest received");
});
test("creator name hidden without consent", () => {
  assert.equal(buyerConceptView({ creatorName: "A", creatorNameConsent: false }).creatorName, null);
  assert.equal(buyerConceptView({ creatorName: "A", creatorNameConsent: true }).creatorName, "A");
});

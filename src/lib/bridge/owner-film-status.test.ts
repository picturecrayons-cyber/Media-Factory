import assert from "node:assert/strict";
import test from "node:test";
import {
  hasCurrentOwnerClearance,
  ownerStatusLabel,
  ownerStatusNextStep,
  ownerStatusStage,
} from "./owner-film-status.ts";

const cleared = { rightsValid: true, legalApproved: true, qcPassed: true };
const chainOfTitlePending = { rightsValid: false, legalApproved: false, qcPassed: true };

test("LICENSING_READY is not shown as cleared while current rights/legal evidence is pending", () => {
  assert.equal(hasCurrentOwnerClearance(chainOfTitlePending), false);
  assert.equal(ownerStatusStage("LICENSING_READY", chainOfTitlePending), "under-review");
  assert.equal(ownerStatusLabel("LICENSING_READY", chainOfTitlePending), "With Bridge for review");
  assert.equal(
    ownerStatusNextStep("LICENSING_READY", [], true, chainOfTitlePending).yours,
    false,
  );
});

test("advanced lifecycle status without loaded gate evidence fails closed", () => {
  assert.equal(ownerStatusStage("LICENSED", undefined), "under-review");
  assert.equal(ownerStatusLabel("LICENSED", undefined), "With Bridge for review");
});

test("only all three current gates place a title in the cleared stage", () => {
  assert.equal(hasCurrentOwnerClearance(cleared), true);
  assert.equal(ownerStatusStage("LICENSING_READY", cleared), "licensed");
  assert.equal(ownerStatusLabel("LICENSING_READY", cleared), "Rights, legal & QC cleared");
  assert.equal(
    ownerStatusNextStep("LICENSING_READY", [], false, cleared).yours,
    false,
  );
});

test("draft, preparing and returned statuses retain their own stages", () => {
  assert.equal(ownerStatusStage("DRAFT", null), "draft");
  assert.equal(ownerStatusStage("PREPARING", null), "submitted");
  assert.equal(ownerStatusStage("CHANGES_REQUESTED", null), "returned");
});

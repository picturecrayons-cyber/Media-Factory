import test from "node:test";
import assert from "node:assert/strict";
import { GENERAL_DEFAULT_RIGHTS_TEMPLATE, defaultRightsWindowEnd } from "./rights-template.ts";

test("general rights template carries the approved defaults without a revenue split", () => {
  assert.equal(GENERAL_DEFAULT_RIGHTS_TEMPLATE.termYears, 5);
  assert.deepEqual(GENERAL_DEFAULT_RIGHTS_TEMPLATE.territories, ["WORLDWIDE"]);
  assert.deepEqual(GENERAL_DEFAULT_RIGHTS_TEMPLATE.languages, ["ALL"]);
  assert.equal(GENERAL_DEFAULT_RIGHTS_TEMPLATE.exclusivity, "NON_EXCLUSIVE");
  assert.deepEqual(GENERAL_DEFAULT_RIGHTS_TEMPLATE.revenueShare, {
    mode: "CUSTOM",
    status: "PENDING_TITLE_SPECIFIC_TERMS",
  });
  assert.ok(GENERAL_DEFAULT_RIGHTS_TEMPLATE.mandatoryGates.includes("EXECUTED_AGREEMENT"));
  assert.ok(GENERAL_DEFAULT_RIGHTS_TEMPLATE.mandatoryGates.includes("OWNER_ACCEPTANCE"));
  assert.ok(GENERAL_DEFAULT_RIGHTS_TEMPLATE.mandatoryGates.includes("CONFIRMED_LICENCE_DATES"));
  assert.ok(GENERAL_DEFAULT_RIGHTS_TEMPLATE.mandatoryGates.includes("INDEPENDENT_LEGAL_APPROVAL"));
});

test("five-year end date is derived only from a supplied start date", () => {
  assert.equal(defaultRightsWindowEnd("2026-12-10T00:00:00.000Z"), "2031-12-10T00:00:00.000Z");
  assert.throws(() => defaultRightsWindowEnd("not-a-date"), /valid confirmed licence start date/i);
});

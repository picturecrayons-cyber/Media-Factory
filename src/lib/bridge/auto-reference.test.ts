import test from "node:test";
import assert from "node:assert/strict";
import { autoDocumentReference, loopLicenseInput } from "./workflow-policy.ts";
test("auto references generated, no manual typing", () => {
  assert.equal(autoDocumentReference("AGR", "Malayalakkara Residency", "858f0ec5a11b"), "AGR-MALAYALAKKARA-RESIDENCY-858F0E");
  assert.match(autoDocumentReference("OWN", "Pranayam 1947!", "f15e0a53"), /^OWN-PRANAYAM-1947-F15E0A$/);
});
test("licence input accepts missing references", () => {
  const parsed = loopLicenseInput.parse({ titleId: "858f0ec5a11b", territories: ["WORLDWIDE"], languages: ["Malayalam"], windowStart: "2026-12-19T00:00:00.000Z", windowEnd: "2031-12-19T00:00:00.000Z", exclusivity: "NON_EXCLUSIVE", rightsOwnerSharePct: 80, distributorSharePct: 20 });
  assert.equal(parsed.agreementReference, undefined);
});

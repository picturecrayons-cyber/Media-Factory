import assert from "node:assert/strict";
import test from "node:test";
import { evidenceText } from "./evidence-text.ts";

test("plain evidence text passes through trimmed", () => {
  assert.equal(evidenceText("  agreement-123  "), "agreement-123");
  assert.equal(evidenceText(null), "");
  assert.equal(evidenceText(undefined), "");
  assert.equal(evidenceText(99), "99");
  assert.equal(evidenceText(["WORLDWIDE", "IN"]), "WORLDWIDE, IN");
});

test("publication-scope object renders as readable text, not a React child object", () => {
  // Exact shape stored on Jananam's grant evidence that crashed the
  // Business page with React error #31.
  const scope = {
    languages: ["Malayalam"],
    windowEnd: "2029-12-20T00:00:00.000Z",
    destination: "CRAYONS_LOOP",
    territories: ["WORLDWIDE"],
    windowStart: "2026-12-19T00:00:00.000Z",
    exploitationModels: ["TVOD"],
    tvodRentalPriceInr: 99,
    includedWithPlan: false,
  };
  const text = evidenceText(scope);
  assert.equal(typeof text, "string");
  assert.match(text, /Crayons Loop/);
  assert.match(text, /WORLDWIDE/);
  assert.match(text, /Malayalam/);
  assert.match(text, /TVOD/);
  assert.match(text, /Rent ₹99/);
  assert.match(text, /Not included with plan/);
  assert.doesNotMatch(text, /\[object Object\]/);
});

test("unknown objects and nested values never produce [object Object]", () => {
  const text = evidenceText({ note: { by: "legal", count: 2 }, empty: null });
  assert.match(text, /note: by: legal · count: 2/);
  assert.doesNotMatch(text, /\[object Object\]/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { safeIsoDate } from "./date-utils.ts";

test("formats valid string and Date values as ISO 8601", () => {
  assert.equal(safeIsoDate("2026-12-18T12:00:00.000Z"), "2026-12-18T12:00:00.000Z");
  assert.equal(safeIsoDate(new Date("2026-12-18T12:00:00.000Z")), "2026-12-18T12:00:00.000Z");
});

test("returns an empty string for absent or invalid dates", () => {
  assert.equal(safeIsoDate(null), "");
  assert.equal(safeIsoDate(undefined), "");
  assert.equal(safeIsoDate("not-a-date"), "");
});

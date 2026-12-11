import assert from "node:assert/strict";
import test from "node:test";
import {
  canManageStudioOperations,
  canReadAssignedStudioEvent,
  canViewStudioFinance,
  isValidScheduleWindow,
} from "./studio-operations-policy.ts";

test("only Studio owner, admin and producer can manage production operations", () => {
  assert.equal(canManageStudioOperations("owner"), true);
  assert.equal(canManageStudioOperations("admin"), true);
  assert.equal(canManageStudioOperations("producer"), true);
  assert.equal(canManageStudioOperations("dit"), false);
});

test("DIT can read only assigned shoot events and never financial statements", () => {
  assert.equal(canReadAssignedStudioEvent("dit", "dit-user", "dit-user"), true);
  assert.equal(canReadAssignedStudioEvent("dit", "another-user", "dit-user"), false);
  assert.equal(canViewStudioFinance("owner"), true);
  assert.equal(canViewStudioFinance("admin"), true);
  assert.equal(canViewStudioFinance("producer"), false);
  assert.equal(canViewStudioFinance("dit"), false);
});

test("schedule windows reject invalid or non-positive durations", () => {
  assert.equal(isValidScheduleWindow("2026-12-10T09:00:00.000Z", "2026-12-10T18:00:00.000Z"), true);
  assert.equal(isValidScheduleWindow("2026-12-10T18:00:00.000Z", "2026-12-10T09:00:00.000Z"), false);
  assert.equal(isValidScheduleWindow("not-a-date", "2026-12-10T18:00:00.000Z"), false);
});

test("schedule date matching normalizes ISO strings and Date objects to the same calendar day", async () => {
  const { studioScheduleDateKey } = await import("./studio-operations-policy.ts");
  assert.equal(studioScheduleDateKey("2026-12-12"), "2026-12-12");
  assert.equal(studioScheduleDateKey(new Date("2026-12-12T00:00:00.000Z")), "2026-12-12");
  assert.equal(studioScheduleDateKey(null), "");
});

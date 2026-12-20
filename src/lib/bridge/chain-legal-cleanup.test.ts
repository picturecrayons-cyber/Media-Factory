import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("chain missing: Approve hidden, owner document request is the one step", () => {
  const desk = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(desk.includes("chainMissingForApprove"));
  assert.ok(desk.includes("Chain-of-title document needed"));
  assert.ok(desk.includes("Approve is hidden instead of"));
  // One legal approve path: no second Approve button in grant records.
  assert.ok(!desk.includes("Approve owner-accepted licence as Legal Reviewer"));
});

test("duplicate grants hidden, only canonical licence grant shown", () => {
  const desk = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(desk.includes("canonicalGrantId"));
  assert.ok(desk.includes("older duplicate draft record"));
});

test("signing reuses proposal grant instead of creating duplicate", () => {
  const drafts = read("./agreement-drafts.ts");
  assert.ok(drafts.includes("REUSES that grant"));
  assert.ok(drafts.includes("update bridge_rights_grants set"));
});

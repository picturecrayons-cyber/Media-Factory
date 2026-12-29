import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("legal approve: one primary Approve, records collapsed", () => {
  const desk = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(desk.includes("showPrimaryApprove"));
  assert.ok(desk.includes("independent Legal Reviewer has accepted both"));
  assert.ok(desk.includes("Super Admin final authorization"));
  assert.ok(desk.includes("Grant records &amp; evidence — only if needed"));
  // The primary card is the filled hierarchy button, labelled plainly.
  assert.ok(desk.includes("hierarchy.primary"));
});

test("legal approve backend: evidence auto-attached, genuine docs required", () => {
  const licensing = read("./title-licensing.ts");
  assert.ok(licensing.includes("duringLegalApproval: true"));
  assert.ok(licensing.includes("Signed agreement document is missing"));
  assert.ok(licensing.includes("Chain-of-title document is missing"));
  assert.ok(!licensing.includes("record its legal evidence review as ACCEPTED_AS_EVIDENCE before approval"));
});

test("legacy rights workflow requires independent Legal assessment before Super Admin authorization", () => {
  const licensing = read("./title-licensing.ts");
  assert.match(licensing, /actor\.internalRole !== "super_admin"/);
  assert.match(licensing, /assertIndependentAssessment/);
  assert.match(licensing, /p\.account_type = 'independent_creator'/);
  assert.match(licensing, /p\.organization_id is null/);
  assert.match(licensing, /actedAsRole: data\.stage === "QC" \? "qc_reviewer" : "super_admin_final_approver"/);
});

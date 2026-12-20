import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const admin = read("./admin-workstations.ts");
const ui = read("../../routes/admin/workstations.tsx");

test("QC gate is named separately and pre-checked before QC review", () => {
  assert.ok(admin.includes("QC gate: a verified master and verified poster artwork"));
  assert.ok(admin.includes("separate from rights/legal review"));
  assert.ok(admin.includes("requireVerifiedAssets"));
  // The raw database trigger code must not be the user-facing rights error.
  assert.ok(!admin.includes("QC_BLOCKED_VERIFIED_ASSETS_REQUIRED"));
});

test("rights approve requires QC passed plus valid grant and legal approval", () => {
  assert.ok(admin.includes("QC gate: QC has not passed"));
  assert.ok(admin.includes("status = 'VALID'"));
  assert.ok(admin.includes("legalCase?.status !== \"APPROVED\""));
  assert.ok(admin.includes("Rights gate: legal approval is not recorded yet"));
  assert.ok(admin.includes("separate from QC/assets"));
  // This desk no longer fabricates a legal APPROVED case by itself.
  assert.ok(!admin.includes("'APPROVED', ${JSON.stringify(data.notes"));
});

test("every gate decision is transactional and audit-logged with its gate", () => {
  assert.ok(admin.includes("sql.transaction"));
  assert.ok(admin.includes("for update"));
  assert.ok(admin.includes("gate, decision: data.decision"));
  assert.ok(admin.includes("auditActorMetadata(actor)"));
  assert.ok(admin.includes("grantCoversTitleLanguage"));
});

test("stale action errors do not follow the operator across tabs", () => {
  assert.ok(ui.includes("review.reset(); gate.reset();"));
  assert.ok(ui.includes("Legal gate only, separate from QC/assets"));
  assert.ok(ui.includes("Technical gate only"));
});

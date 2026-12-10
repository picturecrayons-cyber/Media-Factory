import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { canSubmitLegalEvidenceDecision } from "./rbac.ts";

const workflow = readFileSync(new URL("./workflow.ts", import.meta.url), "utf8");
const licensing = readFileSync(new URL("./title-licensing.ts", import.meta.url), "utf8");
const workstation = readFileSync(new URL("./admin-workstations.ts", import.meta.url), "utf8");
const workflowDesk = readFileSync(new URL("../../components/bridge/workflow-desk.tsx", import.meta.url), "utf8");
const adminDesk = readFileSync(new URL("../../routes/admin/workstations.tsx", import.meta.url), "utf8");

test("only a verified Legal Reviewer role can pass the independent Legal role gate", () => {
  const actor = (internalRole: string | null) => ({
    userId: internalRole ?? "creator",
    emailVerified: true,
    accountType: "independent_creator" as const,
    internalRole: internalRole as "legal_reviewer" | "super_admin" | "admin" | null,
  });
  assert.equal(canSubmitLegalEvidenceDecision(actor("legal_reviewer")), true);
  assert.equal(canSubmitLegalEvidenceDecision(actor("super_admin")), false);
  assert.equal(canSubmitLegalEvidenceDecision(actor("admin")), false);
  assert.equal(canSubmitLegalEvidenceDecision(actor(null)), false);
  assert.equal(canSubmitLegalEvidenceDecision({ ...actor("legal_reviewer"), emailVerified: false }), false);
});

test("every title-level Legal approval entrypoint requires role, title assignment and conflict checks", () => {
  assert.match(workflow, /if \(data\.stage === "LEGAL"\)[\s\S]*?canSubmitLegalEvidenceDecision\(actor\)/);
  assert.match(workflow, /assertActiveTitleLegalReviewerAssignment\(tx, actor\.userId, data\.titleId\)/);
  assert.match(workflow, /assertNoTitleLegalReviewerConflict\(tx, actor/);
  assert.match(licensing, /if \(!canSubmitLegalEvidenceDecision\(actor\)\)[\s\S]*?assertActiveTitleLegalReviewerAssignment\(tx, actor\.userId, lic\.title_id\)/);
  assert.match(licensing, /assertNoTitleLegalReviewerConflict\(tx, actor/);
  assert.match(licensing, /if \(grant\.created_by === actor\.userId\)/);
  assert.doesNotMatch(licensing, /Only the verified Super Admin may approve their own license draft/);
});

test("Admin workstation shortcut cannot create Legal approvals or rejections", () => {
  assert.match(workstation, /data\.decision === "APPROVE" \|\| data\.decision === "REJECT"/);
  assert.match(workstation, /Admin and Super Admin cannot approve or reject Legal cases/);
  assert.match(adminDesk, /canAct=\{false\} actions=\{\[\]\} mutation=\{review\}/);
  assert.match(adminDesk, /Legal decisions require an assigned independent Legal Reviewer/);
});

test("Legal approval UI is not exposed to Super Admin through broad permission inheritance", () => {
  assert.equal((workflowDesk.match(/actor\.internalRole === "legal_reviewer"/g) ?? []).length, 2);
  assert.doesNotMatch(workflowDesk, /hasPermission\(actor, "title\.rights_review"\)/);
});

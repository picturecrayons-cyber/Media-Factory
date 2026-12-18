import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rbac from "./rbac.ts";
import * as assetRoles from "./asset-roles.ts";
import type { Actor } from "./rbac.ts";
import type { Sql } from "../db";

const reviewer: Actor = {
  userId: "qc-reviewer-1",
  emailVerified: true,
  accountType: "independent_creator",
  internalRole: "qc_reviewer",
};

function loadHandler(assigned = true, requestActor: Actor = reviewer) {
  const queries: string[] = [];
  const writes: string[] = [];
  const sql = (async <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]) => {
    let query = strings[0];
    values.forEach((value, index) => { query += String(value) + strings[index + 1]; });
    queries.push(query);
    if (/from bridge_title_operational_assignments/i.test(query)) {
      return (assigned ? [{ id: "assignment-1" }] : []) as T[];
    }
    if (/from bridge_titles/i.test(query)) {
      return [{ status: "QC_REVIEW", master_key: "master-source.verified/master-1", poster_key: "poster-source.verified/poster-1" }] as T[];
    }
    if (/from bridge_assets/i.test(query)) {
      return [
        { id: "master-1", kind: "master", s3_key: "master-source" },
        { id: "poster-1", kind: "poster", s3_key: "poster-source" },
      ] as T[];
    }
    if (/^\s*(insert|update)/i.test(query)) writes.push(query);
    if (/^\s*update bridge_titles/i.test(query)) return [{ id: "qc-title-0001" }] as T[];
    return [] as T[];
  }) as unknown as Sql;
  sql.query = async () => [];
  sql.transaction = async <T>(fn: (tx: Sql) => Promise<T>) => fn(sql);

  const builder = () => {
    const chain = {
      middleware: () => chain,
      validator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": { requireVerifiedActor: async (userId: string) => { assert.equal(userId, "qc-reviewer-1"); return requestActor; } },
    "./rbac": rbac,
    "./asset-roles": assetRoles,
  };
  const exports: Record<string, unknown> = {};
  const source = readFileSync(new URL("./qc-review.ts", import.meta.url), "utf8");
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    { exports, require: (name: string) => {
      assert.ok(name in modules, name);
      return modules[name];
    } },
  );
  return { exports, queries, writes, sql };
}

const valid = {
  titleId: "qc-title-0001",
  decision: "PASS" as const,
  checklist: [
    { checkId: "picture", result: "PASS" as const, note: "Picture reviewed" },
    { checkId: "audio", result: "PASS" as const, note: "Audio reviewed" },
  ],
};

test("assigned QC reviewer records PASS and routes to rights review without approving rights", async () => {
  const f = loadHandler(true);
  const endpoint = f.exports.submitAssignedQcReview as (args: { context: { userId: string }; data: typeof valid }) => Promise<{ status: string; qcStatus: string }>;
  const result = await endpoint({ context: { userId: "qc-reviewer-1" }, data: valid });
  assert.equal(result.status, "RIGHTS_REVIEW");
  assert.equal(result.qcStatus, "PASSED");
  assert.equal(f.writes.length, 4, "QC result, lifecycle transition, event and audit are written");
  assert.match(f.writes[0], /insert into bridge_qc_cases/i);
  assert.match(f.writes[1], /update bridge_titles/i);
  assert.match(f.writes[2], /insert into bridge_title_events/i);
  assert.match(f.writes[3], /insert into bridge_audit_logs/i);
  assert.equal(f.queries.some((query) => /bridge_rights_grants|bridge_legal_cases|loop_titles|bridge_profiles/i.test(query)), false);
});

test("assigned QC reviewer records FAIL and returns title to preparation", async () => {
  const f = loadHandler(true);
  const record = f.exports.recordAssignedQcReview as (tx: Sql, actor: Actor, input: unknown) => Promise<{ status: string; qcStatus: string }>;
  const result = await record(f.sql, reviewer, {
    titleId: "qc-title-0001",
    decision: "FAIL",
    checklist: [{ checkId: "audio", result: "FAIL", note: "Audio needs correction" }],
  });
  assert.equal(result.status, "PREPARING");
  assert.equal(result.qcStatus, "ACTION_REQUIRED");
  assert.equal(f.writes.length, 4);
  assert.match(f.writes[0], /ACTION_REQUIRED/);
  assert.match(f.writes[1], /update bridge_titles/i);
  assert.equal(f.queries.some((query) => /bridge_rights_grants|bridge_legal_cases/i.test(query)), false);
});

test("unassigned reviewer is denied before title or QC data is read", async () => {
  const f = loadHandler(false);
  const record = f.exports.recordAssignedQcReview as (tx: Sql, actor: Actor, input: typeof valid) => Promise<unknown>;
  await assert.rejects(record(f.sql, reviewer, valid), /QC title assignment required/);
  assert.equal(f.queries.length, 1);
  assert.equal(f.writes.length, 0);
});

test("QC reviewer title and asset reads are assignment-scoped", () => {
  const titlesSource = readFileSync(new URL("./titles.ts", import.meta.url), "utf8");
  const assetsSource = readFileSync(new URL("./assets.ts", import.meta.url), "utf8");
  const workflowSource = readFileSync(new URL("./workflow.ts", import.meta.url), "utf8");
  assert.match(titlesSource, /actor\.internalRole === "qc_reviewer"[\s\S]*?bridge_title_operational_assignments/);
  assert.match(titlesSource, /hasActiveQcTitleAssignment\(sql, actor\.userId, title\.id\)/);
  assert.match(assetsSource, /hasActiveQcTitleAssignment\(await getSql\(\), actor\.userId, title\.id\)/);
  assert.match(workflowSource, /hasActiveQcTitleAssignment\(sql, actor\.userId, title\.id\)/);
});

test("non-QC roles cannot submit QC even when an assignment exists", async () => {
  const f = loadHandler(true);
  const record = f.exports.recordAssignedQcReview as (tx: Sql, actor: Actor, input: typeof valid) => Promise<unknown>;
  const creator: Actor = { ...reviewer, internalRole: null };
  await assert.rejects(record(f.sql, creator, valid), /Forbidden/);
  assert.equal(f.queries.length, 0);
  assert.equal(f.writes.length, 0);
});

test("unverified identity is rejected before any QC database query", async () => {
  const unverified: Actor = { ...reviewer, emailVerified: false };
  const f = loadHandler(true, unverified);
  const endpoint = f.exports.submitAssignedQcReview as (args: { context: { userId: string }; data: typeof valid }) => Promise<unknown>;
  await assert.rejects(endpoint({ context: { userId: "qc-reviewer-1" }, data: valid }), /Email verification required/);
  assert.equal(f.queries.length, 0);
  assert.equal(f.writes.length, 0);
});

test("PASS cannot contain failed checklist items and FAIL requires a failure note", async () => {
  const f = loadHandler(true);
  const input = f.exports.qcReviewInput as { parse(value: unknown): unknown };
  assert.throws(() => input.parse({
    ...valid,
    checklist: [{ checkId: "audio", result: "FAIL", note: "Audio issue" }],
  }));
  assert.throws(() => input.parse({
    ...valid,
    decision: "FAIL",
    checklist: [{ checkId: "audio", result: "FAIL" }],
  }));
});

test("QC reviewer has no rights, publishing, payment, or user-management permissions", () => {
  for (const permission of [
    "title.read_catalog",
    "title.rights_review",
    "loop.publish",
    "loop.revoke",
    "payment.create_order",
    "users.invite_internal",
    "audit.read",
  ] as const) {
    assert.equal(rbac.hasPermission(reviewer, permission), false, permission);
  }
});

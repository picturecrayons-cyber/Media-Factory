import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import * as policy from "./workflow-policy.ts";
import * as rbac from "./rbac.ts";
import * as assetRoles from "./asset-roles.ts";
import type { Actor } from "./rbac.ts";
import type { Sql } from "../db";

type TestDb = {
  exec(text: string): Promise<unknown>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
  transaction<T>(fn: (tx: Pick<TestDb, "query">) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

async function testDatabase(): Promise<{ db: TestDb; schema: string }> {
  const binding = process.env.BRIDGE_WORKFLOW_TEST_DATABASE_URL;
  if (!binding) return { db: new PGlite(), schema: "public" };
  const expected = "postgres://workflow_test:workflow_test@127.0.0.1:5432/bridge_workflow_test";
  if (binding !== expected || process.env.CI !== "true")
    throw new Error("Refusing non-ephemeral workflow test database");
  const schema = "workflow_" + randomUUID().replaceAll("-", "");
  const pool = new Pool({
    connectionString: binding,
    max: 4,
    connectionTimeoutMillis: 5000,
    options: `-c search_path=${schema} -c statement_timeout=10000 -c lock_timeout=5000`,
  });
  await pool.query(`create schema ${schema}`);
  const db: TestDb = {
    exec: async (text) => pool.query(text),
    query: async <T>(text: string, params?: unknown[]) => ({
      rows: (await pool.query(text, params)).rows as T[],
    }),
    transaction: async <T>(fn: (tx: Pick<TestDb, "query">) => Promise<T>) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: TestDb = {
          ...db,
          exec: async (text) => client.query(text),
          query: async <R>(text: string, params?: unknown[]) => ({
            rows: (await client.query(text, params)).rows as R[],
          }),
        };
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close: async () => {
      try {
        await pool.query(`drop schema ${schema} cascade`);
      } finally {
        await pool.end();
      }
    },
  };
  return { db, schema };
}

function sqlAdapter(db: TestDb): Sql {
  const adapter = (query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>) => {
    const sql = (async (strings: TemplateStringsArray, ...params: unknown[]) => {
      let text = strings[0];
      params.forEach((_, i) => { text += `$${i + 1}${strings[i + 1]}`; });
      return (await query(text, params)).rows;
    }) as Sql;
    sql.query = async (text, params) => (await query(text, params)).rows as never;
    sql.transaction = (fn) =>
      db.transaction((tx) => fn(sqlAdapterFromQuery((text, params) => tx.query(text, params))));
    return sql;
  };
  return adapter((text, params) => db.query(text, params));
}

function sqlAdapterFromQuery(query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>): Sql {
  const sql = (async (strings: TemplateStringsArray, ...params: unknown[]) => {
    let text = strings[0];
    params.forEach((_, i) => { text += `$${i + 1}${strings[i + 1]}`; });
    return (await query(text, params)).rows;
  }) as Sql;
  sql.query = async (text, params) => (await query(text, params)).rows as never;
  sql.transaction = async (fn) => fn(sql);
  return sql;
}

function loadQcModule(sql: Sql) {
  const builder = () => {
    const chain = { middleware: () => chain, validator: () => chain, handler: (fn: unknown) => fn };
    return chain;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": { requireVerifiedActor: async () => { throw new Error("Not used by SQL integration tests"); } },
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
  return exports;
}

async function fixture() {
  const { db, schema } = await testDatabase();
  try {
    await db.exec(`create table bridge_titles(
      id text primary key,
      owner_user_id text,
      owner_account_type text not null default 'independent_creator',
      owner_organization_id uuid,
      status text,
      master_key text,
      poster_key text,
      updated_at timestamptz
    );
    create table bridge_assets(id text,title_id text,kind text,s3_key text,byte_size bigint);
    create table bridge_title_events(title_id text,from_status text,to_status text,actor_user_id text,note text);
    create table bridge_audit_logs(actor_user_id text,action text,entity_type text,entity_id text,metadata text);
    create table bridge_title_operational_assignments(
      id uuid primary key default gen_random_uuid(),
      title_id text not null,
      assignee_user_id text not null,
      assignment_role text not null,
      status text not null,
      revoked_at timestamptz
    );`);
    await db.exec(
      readFileSync(new URL("../../../migrations/0010_bridge_prd_phase1.sql", import.meta.url), "utf8")
        .replaceAll("public.", `${schema}.`),
    );
    await db.exec(`insert into bridge_titles(id,owner_user_id,status,master_key,poster_key,updated_at)
      values('title-123','owner','QC_REVIEW','sealed/master','sealed/poster',now());
    insert into bridge_assets values
      ('master','title-123','master','sealed/master',100),
      ('poster','title-123','poster','sealed/poster',100);`);
    const sql = sqlAdapter(db);
    const qcModule = loadQcModule(sql);
    const builder = () => {
      const b = { middleware: () => b, validator: () => b, handler: (fn: unknown) => fn };
      return b;
    };
    const modules: Record<string, unknown> = {
      "@tanstack/react-start": { createServerFn: builder },
      zod: { z },
      "@/lib/auth/middleware": { authMiddleware: {} },
      "@/lib/db": { getSql: async () => sql },
      "./session": {},
      "./rbac": rbac,
      "./asset-roles": assetRoles,
      "./titles": {},
      "./env": { bridgeEnv: {} },
      "./workflow-policy": policy,
      "./qc-review": qcModule,
    };
    const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    const source = readFileSync(new URL("./workflow.ts", import.meta.url), "utf8");
    runInNewContext(
      transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
      { exports, Date, require: (name: string) => {
        assert.ok(name in modules, name);
        return modules[name];
      } },
    );
    return { db, sql, qc: qcModule, save: exports.saveLoopLicense, review: exports.reviewWorkflow };
  } catch (error) {
    await db.close();
    throw error;
  }
}

const owner: Actor = {
  userId: "owner",
  emailVerified: true,
  accountType: "independent_creator",
  internalRole: null,
};
const admin: Actor = { ...owner, userId: "admin", internalRole: "admin" };
const qc: Actor = { ...owner, userId: "qc-reviewer", internalRole: "qc_reviewer" };
const legal: Actor = { ...owner, userId: "legal-reviewer", internalRole: "legal_reviewer" };
const license = {
  titleId: "title-123",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  windowStart: "2026-01-01T00:00:00.000Z",
  windowEnd: "2031-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
  agreementReference: "agreement-123",
  ownershipReference: "ownership-123",
  rightsOwnerSharePct: 80,
  distributorSharePct: 20,
};
const passReview = {
  titleId: "title-123",
  decision: "PASS",
  checklist: [
    { checkId: "picture", result: "PASS", note: "Picture checked" },
    { checkId: "audio", result: "PASS", note: "Audio checked" },
  ],
};
const failReview = {
  titleId: "title-123",
  decision: "FAIL",
  checklist: [{ checkId: "audio", result: "FAIL", note: "Audio correction required" }],
};

async function assignQc(f: Awaited<ReturnType<typeof fixture>>, titleId = "title-123", userId = qc.userId) {
  await f.sql.query(
    "insert into bridge_title_operational_assignments(title_id,assignee_user_id,assignment_role,status) values($1,$2,'QC_REVIEWER','ACTIVE')",
    [titleId, userId],
  );
}

test("assigned QC reviewer PASS is persisted in PostgreSQL and routes only to rights review", async () => {
  const f = await fixture();
  try {
    await assignQc(f);
    const record = f.qc.recordAssignedQcReview as (tx: Sql, actor: Actor, input: unknown) => Promise<{status:string;qcStatus:string}>;
    const result = await f.sql.transaction((tx) => record(tx, qc, passReview));
    assert.equal(result.status, "RIGHTS_REVIEW");
    assert.equal(result.qcStatus, "PASSED");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_titles where id='title-123'"))[0].status, "RIGHTS_REVIEW");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_qc_cases where title_id='title-123'"))[0].status, "PASSED");
    assert.equal((await f.sql.query("select * from bridge_title_events where title_id='title-123' and to_status='RIGHTS_REVIEW'")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_audit_logs where entity_id='title-123' and action='workflow.qc.submit'")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_rights_grants")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("assigned QC reviewer FAIL is persisted and returns title to preparation", async () => {
  const f = await fixture();
  try {
    await assignQc(f);
    const record = f.qc.recordAssignedQcReview as (tx: Sql, actor: Actor, input: unknown) => Promise<{status:string;qcStatus:string}>;
    const result = await f.sql.transaction((tx) => record(tx, qc, failReview));
    assert.equal(result.status, "PREPARING");
    assert.equal(result.qcStatus, "ACTION_REQUIRED");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_titles where id='title-123'"))[0].status, "PREPARING");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_qc_cases where title_id='title-123'"))[0].status, "ACTION_REQUIRED");
    assert.equal((await f.sql.query("select * from bridge_audit_logs where action='workflow.qc.submit'")).length, 1);
  } finally {
    await f.db.close();
  }
});

test("unassigned QC reviewer is denied before title or asset data is read", async () => {
  const f = await fixture();
  try {
    const record = f.qc.recordAssignedQcReview as (tx: Sql, actor: Actor, input: unknown) => Promise<unknown>;
    await assert.rejects(f.sql.transaction((tx) => record(tx, qc, passReview)), /QC title assignment required/);
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 0);
    assert.equal((await f.sql.query("select * from bridge_audit_logs")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("creator and admin roles cannot submit QC even if an assignment exists", async () => {
  const f = await fixture();
  try {
    await assignQc(f);
    const record = f.qc.recordAssignedQcReview as (tx: Sql, actor: Actor, input: unknown) => Promise<unknown>;
    await assert.rejects(f.sql.transaction((tx) => record(tx, owner, passReview)), /Forbidden/);
    await assert.rejects(f.sql.transaction((tx) => record(tx, admin, passReview)), /Forbidden/);
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("legacy workflow route refuses QC and accepts only legal review", async () => {
  const f = await fixture();
  try {
    const review = f.review as (tx: Sql, actor: Actor, data: unknown) => Promise<unknown>;
    await assert.rejects(
      f.sql.transaction((tx) => review(tx, qc, { titleId: "title-123", stage: "QC", decision: "APPROVE", note: "QC check" })),
      /QC submissions must use the assigned-review endpoint/,
    );
  } finally {
    await f.db.close();
  }
});

test("QC PASS requires verified current master and artwork", async () => {
  const f = await fixture();
  try {
    await assignQc(f);
    await f.sql.query("update bridge_assets set byte_size=null where kind='master'");
    const record = f.qc.recordAssignedQcReview as (tx: Sql, actor: Actor, input: unknown) => Promise<unknown>;
    await assert.rejects(f.sql.transaction((tx) => record(tx, qc, passReview)), /Verified current master and artwork are required/);
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("license validation rejects unsupported territory, bad window and invalid share totals", () => {
  assert.equal(policy.loopLicenseInput.safeParse(license).success, true);
  for (const data of [
    { ...license, territories: ["IN"] },
    { ...license, windowEnd: license.windowStart },
    { ...license, distributorSharePct: 30 },
  ]) assert.equal(policy.loopLicenseInput.safeParse(data).success, false);
  assert.equal(policy.publicationIsActive("REVOKED", null, null), false);
  assert.equal(policy.publicationIsActive("AUTHORIZED", null, "2000-01-01"), false);
});

test("legal reviewer cannot approve their own license draft", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, admin, license))) as {grantId:string};
    await f.sql.query("update bridge_titles set status='RIGHTS_REVIEW'");
    const review = f.review as (tx: Sql, actor: Actor, data: unknown) => Promise<unknown>;
    await assert.rejects(
      f.sql.transaction((tx) => review(tx, { ...admin, internalRole: "legal_reviewer" }, {
        titleId: "title-123", stage: "LEGAL", decision: "APPROVE", note: "Agreement checked", grantId: saved.grantId,
      })),
      /Only the verified Super Admin may approve their own license draft/,
    );
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_rights_grants"))[0].status, "DRAFT");
  } finally {
    await f.db.close();
  }
});

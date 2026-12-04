import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db";

import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rbac from "./rbac.ts";

type TestActor = { userId: string; accountType: string; internalRole: string | null; emailVerified?: boolean };
function loadInvestorModule(candidates: readonly TestActor[], sqlOverride?: Sql) {
  let databaseCalls = 0;
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": {
      createServerFn: () => {
        const chain = { middleware: () => chain, validator: () => chain, handler: (fn: unknown) => fn };
        return chain;
      },
    },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => { databaseCalls += 1; if (sqlOverride) return sqlOverride; throw new Error("database must not be reached"); } },
    "./guards": { assertNotDevUser: () => undefined },
    "./session": {
      requireVerifiedActor: async (userId: string) => {
        const candidate = candidates.find((item) => item.userId === userId);
        if (!candidate) throw new Error("Unknown test actor");
        return { ...candidate, emailVerified: candidate.emailVerified ?? true };
      },
    },
    "./titles": { loadTitle: async () => { databaseCalls += 1; return null; } },
    "./rbac": rbac,
    "./audit": {
      writeAudit: async (event: { actorUserId: string; action: string; entityType: string; entityId: string; metadata: Record<string, unknown> }, tx: Sql) => {
        await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
          values (${event.actorUserId}, ${event.action}, ${event.entityType}, ${event.entityId}, ${JSON.stringify(event.metadata)})`;
      },
    },
  };
  const exports: Record<string, (...args: never[]) => unknown> = {};
  const source = readFileSync(new URL("./investor.ts", import.meta.url), "utf8");
  runInNewContext(transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText, {
    exports, crypto: { randomUUID }, require: (name: string) => {
      assert.ok(name in modules, `unexpected module: ${name}`);
      return modules[name];
    },
  });
  return { exports, getDatabaseCalls: () => databaseCalls };
}

const investorModule = loadInvestorModule([]);
const persistInvestorInvestment = investorModule.exports.persistInvestorInvestment as (sql: Sql, actorUserId: string, data: Omit<typeof assignment, "investorUserId"> & { investorUserId: string | null }) => Promise<{ titleId: string; entitlementGranted: boolean; ownershipChanged: boolean }>;

function adapter(run: (text: string, params: unknown[]) => Promise<unknown[]>, transaction?: <T>(fn: (tx: Sql) => Promise<T>) => Promise<T>): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0];
    values.forEach((_, index) => { text += `$${index + 1}${strings[index + 1]}`; });
    return await run(text, values) as T[];
  }) as Sql;
  sql.query = async <T>(text: string, params: unknown[] = []) => await run(text, params) as T[];
  sql.transaction = transaction ?? (async <T>(fn: (tx: Sql) => Promise<T>) => fn(sql));
  return sql;
}

async function fixture() {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(`
    create table bridge_titles(id text primary key, name text not null, created_at timestamptz not null default now());
    create table bridge_profiles(
      user_id text primary key, account_type text not null,
      internal_role text, email_verified boolean not null
    );
    create table bridge_title_investors(
      id text primary key, title_id text not null references bridge_titles(id),
      investor_name text not null, investor_user_id text references bridge_profiles(user_id),
      investment_reference text, invested_amount_paise bigint not null,
      currency text not null, participation_percent numeric(7,4) not null,
      notes text, created_by text not null, created_at timestamptz not null default now()
    );
    create table bridge_audit_logs(
      actor_user_id text not null, action text not null, entity_type text not null,
      entity_id text, metadata text not null
    );
    insert into bridge_titles(id, name) values ('title-123456', 'Isolation Test Title');
    insert into bridge_profiles(user_id,account_type,internal_role,email_verified)
      values ('investor-123','investor',null,true), ('buyer-123','buyer',null,true),
             ('unverified-123','investor',null,false);
  `);
  function make(query: (text: string, params: unknown[]) => Promise<unknown[]>): Sql {
    return adapter(query, async <T>(fn: (tx: Sql) => Promise<T>) =>
      pg.transaction(async (tx) => fn(make(async (text, params) => (await tx.query(text, params)).rows))));
  }
  const sql = make(async (text, params) => (await pg.query(text, params)).rows);
  return { pg, sql };
}

const assignment = {
  titleId: "title-123456",
  investorName: "Verified Investor",
  investorUserId: "investor-123",
  investmentReference: "INV-001",
  investedAmountPaise: 1250000,
  currency: "INR" as const,
  participationPercent: 35,
  notes: "Executed agreement reference",
};

test("persists a verified Investor assignment and audit event atomically", async () => {
  const f = await fixture();
  try {
    const result = await persistInvestorInvestment(f.sql, "super-admin", assignment);
    assert.equal(result.titleId, assignment.titleId);
    assert.equal(result.entitlementGranted, false);
    assert.equal(result.ownershipChanged, false);
    const rows = await f.sql<{ investor_user_id: string; participation_percent: string }>`
      select investor_user_id, participation_percent from bridge_title_investors
    `;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].investor_user_id, "investor-123");
    assert.equal(Number(rows[0].participation_percent), 35);
    const audit = await f.sql<{ action: string }>`select action from bridge_audit_logs`;
    assert.deepEqual(audit.map((row) => row.action), ["finance.investor_assignment_created"]);
  } finally {
    await f.pg.close();
  }
});

test("rejects Buyer and unverified account identities before creating an assignment", async () => {
  const f = await fixture();
  try {
    for (const investorUserId of ["buyer-123", "unverified-123"]) {
      await assert.rejects(
        persistInvestorInvestment(f.sql, "super-admin", { ...assignment, investorUserId }),
        /verified Investor account/,
      );
    }
    assert.equal((await f.sql`select id from bridge_title_investors`).length, 0);
    assert.equal((await f.sql`select action from bridge_audit_logs`).length, 0);
  } finally {
    await f.pg.close();
  }
});

test("rejects assignments that would take aggregate participation above 100 percent", async () => {
  const f = await fixture();
  try {
    await persistInvestorInvestment(f.sql, "super-admin", assignment);
    await assert.rejects(
      persistInvestorInvestment(f.sql, "super-admin", {
        ...assignment, investorName: "Second Investor", investorUserId: null, participationPercent: 65.0001,
      }),
      /cannot exceed 100%/,
    );
    const rows = await f.sql<{ total: string }>`
      select sum(participation_percent)::text as total from bridge_title_investors
    `;
    assert.equal(Number(rows[0].total), 35);
  } finally {
    await f.pg.close();
  }
});

test("rolls back the investor record when its audit write fails", async () => {
  const f = await fixture();
  try {
    await f.pg.exec("drop table bridge_audit_logs");
    await assert.rejects(persistInvestorInvestment(f.sql, "super-admin", assignment));
    assert.equal((await f.sql`select id from bridge_title_investors`).length, 0);
  } finally {
    await f.pg.close();
  }
});

test("rejects assignments for a missing title without writing an audit event", async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      persistInvestorInvestment(f.sql, "super-admin", { ...assignment, titleId: "missing-title" }),
      /Title not found/,
    );
    assert.equal((await f.sql`select id from bridge_title_investors`).length, 0);
    assert.equal((await f.sql`select action from bridge_audit_logs`).length, 0);
  } finally {
    await f.pg.close();
  }
});


test("Investor Management server functions reject every non-Super-Admin role before database access", async () => {
  const candidates = [
    { userId: "creator-123", accountType: "independent_creator", internalRole: null },
    { userId: "studio-123", accountType: "studio", internalRole: null },
    { userId: "buyer-123", accountType: "buyer", internalRole: null },
    { userId: "investor-123", accountType: "investor", internalRole: null },
    { userId: "finance-123", accountType: "independent_creator", internalRole: "finance" },
    { userId: "legal-123", accountType: "independent_creator", internalRole: "legal_reviewer" },
    { userId: "qc-123", accountType: "independent_creator", internalRole: "qc_reviewer" },
    { userId: "admin-123", accountType: "independent_creator", internalRole: "admin" },
    { userId: "viewer-123", accountType: "independent_creator", internalRole: "viewer" },
    { userId: "unverified-super-123", accountType: "independent_creator", internalRole: "super_admin", emailVerified: false },
  ] as const;
  const { exports, getDatabaseCalls } = loadInvestorModule(candidates);
  const data = {
    titleId: "title-123456",
    investorName: "Test Investor",
    investorUserId: null,
    investedAmountPaise: 10000,
    currency: "INR",
    participationPercent: 10,
  };
  for (const candidate of candidates) {
    for (const name of ["listAdminInvestorInvestments", "listVerifiedInvestorAccounts"]) {
      await assert.rejects(
        Promise.resolve((exports[name] as (args: unknown) => unknown)({ context: { userId: candidate.userId } })),
        /Forbidden|Email verification/,
        `${candidate.internalRole ?? candidate.accountType} must not call ${name}`,
      );
    }
    await assert.rejects(
      Promise.resolve((exports.createInvestorInvestment as (args: unknown) => unknown)({
        context: { userId: candidate.userId },
        data,
      })),
      /Forbidden|Email verification/,
      `${candidate.internalRole ?? candidate.accountType} must not create an investor record`,
    );
  }
  assert.equal(getDatabaseCalls(), 0, "unauthorized endpoint calls must be rejected before database access");
});

test("Investor self-service returns only rows bound to the authenticated Investor identity", async () => {
  const f = await fixture();
  try {
    await f.pg.exec(`
      insert into bridge_profiles(user_id,account_type,internal_role,email_verified)
        values ('investor-456','investor',null,true);
      insert into bridge_title_investors
        (id,title_id,investor_name,investor_user_id,investment_reference,invested_amount_paise,currency,participation_percent,notes,created_by)
      values
        ('investment-a','title-123456','Investor A','investor-123','A-001',10000,'INR',10,null,'super-admin'),
        ('investment-b','title-123456','Investor B','investor-456','B-001',20000,'INR',20,null,'super-admin');
    `);
    const queries: Array<{ text: string; params: unknown[] }> = [];
    const scopedSql = adapter(async (text, params) => {
      queries.push({ text, params });
      return await f.sql.query(text, params);
    });
    const { exports } = loadInvestorModule([
      { userId: "investor-123", accountType: "investor", internalRole: null },
      { userId: "investor-456", accountType: "investor", internalRole: null },
    ], scopedSql);
    const list = exports.listInvestorInvestments as (args: unknown) => Promise<{ investments: Array<{ id: string }> }>;
    const first = await list({ context: { userId: "investor-123" } });
    const second = await list({ context: { userId: "investor-456" } });
    assert.deepEqual(first.investments.map((row) => row.id), ["investment-a"]);
    assert.deepEqual(second.investments.map((row) => row.id), ["investment-b"]);
    assert.equal(queries.length, 2);
    for (const query of queries) {
      assert.ok(query.text.includes("where i.investor_user_id = $1"));
    }
    assert.deepEqual(queries.map((query) => query.params), [["investor-123"], ["investor-456"]]);
  } finally {
    await f.pg.close();
  }
});


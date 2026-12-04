import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db";
import { persistInvestorInvestment } from "./investor";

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
    create table bridge_titles(id text primary key);
    create table bridge_profiles(
      user_id text primary key, account_type text not null,
      internal_role text, email_verified boolean not null
    );
    create table bridge_title_investors(
      id text primary key, title_id text not null references bridge_titles(id),
      investor_name text not null, investor_user_id text references bridge_profiles(user_id),
      investment_reference text, invested_amount_paise bigint not null,
      currency text not null, participation_percent numeric(7,4) not null,
      notes text, created_by text not null
    );
    create table bridge_audit_logs(
      actor_user_id text not null, action text not null, entity_type text not null,
      entity_id text, metadata text not null
    );
    insert into bridge_titles(id) values ('title-123456');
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

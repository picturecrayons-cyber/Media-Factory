import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rbac from "./rbac.ts";
import { INTERNAL_TEST_RECORD_DEPENDENCY_TABLES, lockInternalTestRecordDependencies } from "./internal-test-records-policy.ts";

const expectedBinding = "postgres://workflow_test:workflow_test@127.0.0.1:5432/bridge_workflow_test";
const binding = process.env.BRIDGE_WORKFLOW_TEST_DATABASE_URL;
const testEnabled = Boolean(binding && process.env.CI === "true");

interface SqlAdapter {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<any[]>;
  query(text: string, params?: unknown[]): Promise<any[]>;
  transaction?: (fn: (tx: SqlAdapter) => Promise<any>) => Promise<any>;
}

async function harness() {
  assert.equal(binding, expectedBinding, "only disposable CI PostgreSQL is permitted");
  assert.equal(process.env.CI, "true", "refusing to run outside CI");

  const schema = "internal_test_" + randomUUID().replaceAll("-", "");
  const pool = new Pool({
    connectionString: binding,
    max: 4,
    connectionTimeoutMillis: 5000,
    options: `-c search_path=${schema},public -c statement_timeout=10000 -c lock_timeout=5000`,
  });

  try {
    await pool.query("create schema " + schema);

    const migrationNames = ["bridge_titles", "bridge_assets", "bridge_payments", "bridge_entitlements", "bridge_audit_logs"];
    for (const name of migrationNames) {
      const exists = await pool.query("select to_regclass($1) as present", [schema + "." + name]);
      if (exists.rows[0].present) throw new Error("Refusing to overwrite migration-created test table: " + name);
    }

    // Build the core schema from the same migration used by the application.
    await pool.query(readFileSync(new URL("../../../migrations/0004_bridge.sql", import.meta.url), "utf8"));

    // Replay both feature migrations in this isolated schema, not public/Production.
    for (const migrationFile of [
      "../../../migrations/9998_internal_test_asset_verifications.sql",
      "../../../migrations/9999_internal_test_records.sql",
    ]) {
      const migrationSql = readFileSync(new URL(migrationFile, import.meta.url), "utf8")
        .replaceAll("public.", schema + ".");
      await pool.query(migrationSql);
    }

    // Archive lifecycle columns are already part of the current Bridge schema;
    // keep this disposable fixture aligned while the canonical base migration
    // remains the source for owner_account_type and bridge_audit_logs.
    await pool.query(`
      alter table ${schema}.bridge_titles
        add column if not exists archived_at timestamptz,
        add column if not exists archived_by text,
        add column if not exists archive_reason text,
        add column if not exists previous_status text,
        add column if not exists merged_into_title_id text
    `);

    const migrationTables = new Set(["bridge_titles", "bridge_assets", "bridge_payments", "bridge_entitlements", "bridge_audit_logs"]);
    for (const table of INTERNAL_TEST_RECORD_DEPENDENCY_TABLES) {
      if (migrationTables.has(table)) continue;
      await pool.query(
        "create table " + schema + "." + table +
        " (id text, title_id text, bridge_title_id text, retiring_title_id text, canonical_title_id text, title_ids numeric[])",
      );
    }

    await pool.query(`
      create table ${schema}.bridge_title_archive_events (
        id bigserial primary key, title_id text not null, action text not null,
        actor_user_id text not null, actor_role text not null, organization_id uuid,
        previous_state jsonb not null, new_state jsonb not null, reason text not null,
        request_id text, created_at timestamptz not null default now()
      )
    `);

    // Explicit clean-database contract: these must come from the migration replay.
    const schemaContract = await pool.query(
      `select
         exists (
           select 1 from information_schema.columns
           where table_schema = $1 and table_name = 'bridge_titles'
             and column_name = 'owner_account_type'
         ) as owner_account_type_present,
         to_regclass($2) is not null as bridge_audit_logs_present`,
      [schema, schema + ".bridge_audit_logs"],
    );
    assert.equal(schemaContract.rows[0].owner_account_type_present, true);
    assert.equal(schemaContract.rows[0].bridge_audit_logs_present, true);

    await pool.query(
      `insert into ${schema}.bridge_titles
        (id, slug, name, owner_user_id, owner_account_type, status, is_internal_test)
       values ('qa-title-0001','qa-title-0001','QA Internal Test Fixture',
         'studio-test-owner','studio','DRAFT',true)`,
    );

    const admin = { userId:"admin-test-user", emailVerified:true, accountType:"independent_creator", internalRole:"admin", organizationId:null };
    const studio = { userId:"studio-test-owner", emailVerified:true, accountType:"studio", internalRole:null, organizationId:null };
    let failAudit = false;
    const adapter = (query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>): SqlAdapter => {
      const sql = Object.assign(
        async (strings: TemplateStringsArray, ...values: unknown[]): Promise<any[]> => {
          let text = strings[0];
          values.forEach((_, i) => { text += "$" + (i + 1) + strings[i + 1]; });
          return (await query(text, values)).rows;
        },
        {
          query: async (text: string, params: unknown[] = []): Promise<any[]> =>
            (await query(text, params)).rows,
        },
      );
      return sql;
    };
    const poolSql = adapter((text, params) => pool.query(text, params));
    poolSql.transaction = async (fn: (tx: SqlAdapter) => Promise<any>): Promise<any> => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx = adapter((text, params) => client.query(text, params));
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    };
    const modules: Record<string, any> = {
      "node:crypto": { randomUUID },
      "@tanstack/react-start": { createServerFn: () => { const builder = { middleware: () => builder, validator: () => builder, handler: (fn: (args: any) => any) => fn }; return builder; } },
      "zod": { z },
      "@/lib/auth/middleware": { authMiddleware: {} },
      "@/lib/db": { getSql: async () => poolSql },
      "@/lib/bridge/rbac": rbac,
      "@/lib/bridge/internal-test-records-policy": {
        INTERNAL_TEST_RECORD_DEPENDENCY_TABLES,
        lockInternalTestRecordDependencies: (sql: SqlAdapter) => lockInternalTestRecordDependencies(sql, schema),
      },
      "@/lib/bridge/session": { requireVerifiedActor: async (userId: string) => userId === admin.userId ? admin : studio },
      "@/lib/bridge/guards": { assertNotDevUser: () => undefined },
      "@/lib/bridge/audit": { writeAudit: async (event: any, tx: SqlAdapter) => {
        if (failAudit) throw new Error("synthetic audit failure");
        await tx.query(
          `insert into ${schema}.bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata) values($1,$2,$3,$4,$5)`,
          [event.actorUserId,event.action,event.entityType,event.entityId,JSON.stringify(event.metadata ?? {})],
        );
      } },
    };
    const exports: Record<string, any> = {};
    const source = readFileSync(new URL("./internal-test-records.ts", import.meta.url), "utf8").replaceAll("public.", schema + ".");
    runInNewContext(
      transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
      { exports, require: (name: string) => { assert.ok(name in modules, "unexpected import " + name); return modules[name]; } },
    );
    const close = async () => {
      try { await pool.query("drop schema " + schema + " cascade"); }
      finally { await pool.end(); }
    };
    return { pool, schema, exports, admin, studio, close, setFailAudit: (value: boolean) => { failAudit = value; } };
  } catch (error) {
    await pool.query("drop schema " + schema + " cascade").catch(() => undefined);
    await pool.end();
    throw error;
  }
}

test("clean migration replay provides owner_account_type and bridge_audit_logs before internal-record tests", { skip: !testEnabled }, async () => {
  const h = await harness();
  try {
    const result = await h.pool.query(
      `select
         exists (select 1 from information_schema.columns
                 where table_schema=$1 and table_name='bridge_titles'
                   and column_name='owner_account_type') as owner_account_type_present,
         to_regclass($2) is not null as bridge_audit_logs_present`,
      [h.schema, h.schema + ".bridge_audit_logs"],
    );
    assert.equal(result.rows[0].owner_account_type_present, true);
    assert.equal(result.rows[0].bridge_audit_logs_present, true);
  } finally { await h.close(); }
});

test("Admin can list internal fixtures while Studio owner is denied", { skip: !testEnabled }, async () => {
  const h = await harness();
  try {
    const records = await h.exports.listInternalTestRecords({ context: { userId:h.admin.userId } });
    assert.equal(records.records.length, 1);
    assert.equal(records.records[0].id, "qa-title-0001");
    await assert.rejects(h.exports.listInternalTestRecords({ context: { userId:h.studio.userId } }), /Forbidden/);
  } finally { await h.close(); }
});

test("archive is blocked when any dependent asset exists and leaves title/history unchanged", { skip: !testEnabled }, async () => {
  const h = await harness();
  try {
    await h.pool.query("insert into bridge_assets(id,title_id,kind,s3_key,created_by) values('asset-1','qa-title-0001','screener','qa/asset-1','admin-test-user')");
    await assert.rejects(h.exports.archiveInternalTestRecord({ context:{userId:h.admin.userId}, data:{titleId:"qa-title-0001",reason:"Synthetic test archive guard"} }), /assets=1/);
    const title = await h.pool.query("select archived_at from bridge_titles where id='qa-title-0001'");
    assert.equal(title.rows[0].archived_at, null);
    assert.equal((await h.pool.query("select * from bridge_title_archive_events")).rowCount, 0);
  } finally { await h.close(); }
});

test("archive and restore commit metadata, immutable events and audit rows together", { skip: !testEnabled }, async () => {
  const h = await harness();
  try {
    const archived = await h.exports.archiveInternalTestRecord({ context:{userId:h.admin.userId}, data:{titleId:"qa-title-0001",reason:"Synthetic test record archival"} });
    assert.equal(archived.ok, true);
    let row = await h.pool.query("select status, archived_at, archived_by, archive_reason, previous_status from bridge_titles where id='qa-title-0001'");
    assert.equal(row.rows[0].status, "DRAFT");
    assert.ok(row.rows[0].archived_at);
    assert.equal(row.rows[0].archived_by, h.admin.userId);
    assert.equal(row.rows[0].previous_status, "DRAFT");
    assert.equal((await h.pool.query("select action from bridge_title_archive_events order by id")).rows[0].action, "SOFT_ARCHIVE");
    assert.equal((await h.pool.query("select count(*)::int as count from bridge_audit_logs")).rows[0].count, 1);
    const restored = await h.exports.restoreInternalTestRecord({ context:{userId:h.admin.userId}, data:{titleId:"qa-title-0001"} });
    assert.equal(restored.ok, true);
    row = await h.pool.query("select status, archived_at, archived_by, archive_reason, previous_status from bridge_titles where id='qa-title-0001'");
    assert.equal(row.rows[0].status, "DRAFT");
    assert.equal(row.rows[0].archived_at, null);
    assert.equal(row.rows[0].archived_by, null);
    assert.equal(row.rows[0].archive_reason, null);
    assert.equal(row.rows[0].previous_status, null);
    assert.deepEqual((await h.pool.query("select action from bridge_title_archive_events order by id")).rows.map((r) => r.action), ["SOFT_ARCHIVE","RESTORE"]);
    assert.equal((await h.pool.query("select count(*)::int as count from bridge_audit_logs")).rows[0].count, 2);
  } finally { await h.close(); }
});

test("audit failure rolls back archive metadata and archive event in the same transaction", { skip: !testEnabled }, async () => {
  const h = await harness();
  try {
    h.setFailAudit(true);
    await assert.rejects(h.exports.archiveInternalTestRecord({ context:{userId:h.admin.userId}, data:{titleId:"qa-title-0001",reason:"Synthetic audit rollback"} }), /synthetic audit failure/);
    const title = await h.pool.query("select archived_at, archived_by, archive_reason from bridge_titles where id='qa-title-0001'");
    assert.equal(title.rows[0].archived_at, null);
    assert.equal(title.rows[0].archived_by, null);
    assert.equal(title.rows[0].archive_reason, null);
    assert.equal((await h.pool.query("select * from bridge_title_archive_events")).rowCount, 0);
  } finally { await h.close(); }
});


test("dependency SHARE locks block concurrent inserts until archive transaction commits", { skip: !testEnabled }, async () => {
  const h = await harness();
  const first = await h.pool.connect();
  const second = await h.pool.connect();
  try {
    await first.query("begin");
    await lockInternalTestRecordDependencies({ query: async (text, params) => (await first.query(text, params)).rows }, h.schema);
    await second.query("begin");
    await second.query("set local lock_timeout = '200ms'");
    await assert.rejects(
      second.query("insert into bridge_assets(id,title_id,kind,s3_key,created_by) values('concurrent-asset','qa-title-0001','screener','qa/concurrent-asset','admin-test-user')"),
      (error: any) => error?.code === "55P03",
    );
    await second.query("rollback");
    await first.query("commit");
    await second.query("begin");
    await second.query("insert into bridge_assets(id,title_id,kind,s3_key,created_by) values('concurrent-asset','qa-title-0001','screener','qa/concurrent-asset','admin-test-user')");
    await second.query("commit");
    assert.equal((await h.pool.query("select count(*)::int as count from bridge_assets where id='concurrent-asset'")).rows[0].count, 1);
  } catch (error) {
    await Promise.all([
      second.query("rollback").catch(() => undefined),
      first.query("rollback").catch(() => undefined),
    ]);
    throw error;
  } finally {
    first.release();
    second.release();
    await h.close();
  }
});


test("Studio owner is denied the server-side linked asset verification action", async () => {
  const studio = { userId: "studio-verification-owner", emailVerified: true, accountType: "studio", internalRole: null, organizationId: null };
  const modules: Record<string, any> = {
    "node:crypto": { randomUUID },
    "@tanstack/react-start": {
      createServerFn: () => {
        const builder = { middleware: () => builder, validator: () => builder, handler: (fn: (args: any) => any) => fn };
        return builder;
      },
    },
    "zod": { z: { object: () => ({}), string: () => ({ min: () => ({ max: () => ({}) }) }) } },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => { throw new Error("Studio owner reached database"); } },
    "@/lib/bridge/rbac": rbac,
    "@/lib/bridge/session": { requireVerifiedActor: async () => studio },
    "@/lib/bridge/guards": { assertNotDevUser: () => undefined },
    "@/lib/bridge/audit": { writeAudit: async () => { throw new Error("Studio owner reached audit"); } },
    "@/lib/bridge/oci-object-storage.server": { verifyTestingObject: async () => { throw new Error("Studio owner reached OCI"); } },
  };
  const exports: Record<string, any> = {};
  const source = (await import("node:fs")).readFileSync(
    new URL("./internal-test-asset-verification.ts", import.meta.url),
    "utf8",
  );
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    { exports, require: (name: string) => { assert.ok(name in modules, "unexpected import " + name); return modules[name]; } },
  );
  await assert.rejects(
    exports.verifyInternalTestRecordAssets({ context: { userId: studio.userId }, data: { titleId: "qa-title-0001" } }),
    /Forbidden/,
  );
});

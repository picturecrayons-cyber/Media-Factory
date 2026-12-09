import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { INTERNAL_TEST_RECORD_DEPENDENCY_TABLES, lockInternalTestRecordDependencies } from "./internal-test-records-policy.ts";

const expectedBinding = "postgres://workflow_test:workflow_test@127.0.0.1:5432/bridge_workflow_test";
const binding = process.env.BRIDGE_WORKFLOW_TEST_DATABASE_URL;

test("archive dependency locks block concurrent child-row inserts until archive transaction completes", { skip: !binding }, async () => {
  assert.equal(binding, expectedBinding, "only the disposable CI PostgreSQL database is permitted");
  assert.equal(process.env.CI, "true", "refusing to run outside CI");
  const schema = "internal_test_" + randomUUID().replaceAll("-", "");
  const pool = new Pool({ connectionString: binding, max: 3, connectionTimeoutMillis: 5000 });
  const archiveClient = await pool.connect();
  const writerClient = await pool.connect();
  try {
    await pool.query("create schema " + schema);
    for (const table of INTERNAL_TEST_RECORD_DEPENDENCY_TABLES) {
      await pool.query("create table " + schema + "." + table + " (id text, title_id text, bridge_title_id text, retiring_title_id text, canonical_title_id text, title_ids numeric[])");
    }
    await archiveClient.query("BEGIN");
    await lockInternalTestRecordDependencies({ query: async (sql, params) => (await archiveClient.query(sql, params)).rows }, schema);
    await writerClient.query("BEGIN");
    await writerClient.query("SET LOCAL lock_timeout = '200ms'");
    await assert.rejects(
      writerClient.query("insert into " + schema + ".bridge_assets(id,title_id) values('concurrent-asset','test-title')"),
      (error: { code?: string }) => error.code === "55P03",
      "dependency insert must wait behind the archive SHARE lock",
    );
    await writerClient.query("ROLLBACK");
    await archiveClient.query("COMMIT");
    await writerClient.query("BEGIN");
    await writerClient.query("insert into " + schema + ".bridge_assets(id,title_id) values('after-archive','test-title')");
    await writerClient.query("COMMIT");
    const inserted = await pool.query("select count(*)::int as count from " + schema + ".bridge_assets");
    assert.equal(inserted.rows[0].count, 1);
  } finally {
    try { await archiveClient.query("ROLLBACK"); } catch { /* preserve test failure */ }
    try { await writerClient.query("ROLLBACK"); } catch { /* preserve test failure */ }
    archiveClient.release(); writerClient.release();
    await pool.query("drop schema if exists " + schema + " cascade");
    await pool.end();
  }
});

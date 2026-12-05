#!/usr/bin/env node
/**
 * Replay only the exact-version Testing migrations whose source files have
 * been recovered and recorded in the 174-version source manifest.
 *
 * This runner is intentionally restricted to the disposable local Supabase
 * Postgres endpoint used by CI. It cannot connect to hosted Testing or
 * Production databases.
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "supabase/testing-recovered-migrations");
const FIXTURE = join(ROOT, "supabase/testing-replay-fixtures/bridge_rights_evidence_baseline.sql");
const DATABASE_URL = process.env.SUPABASE_REPLAY_DATABASE_URL?.trim();

if (!DATABASE_URL) throw new Error("SUPABASE_REPLAY_DATABASE_URL is required");
const parsed = new URL(DATABASE_URL);
if (
  !["postgres:", "postgresql:"].includes(parsed.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
  parsed.port !== "55432" ||
  parsed.pathname !== "/postgres" ||
  decodeURIComponent(parsed.username) !== "postgres" ||
  parsed.search || parsed.hash
) {
  throw new Error("Testing feature replay is restricted to local Supabase Postgres at localhost:55432/postgres");
}

const EXPECTED = [
  "20261116224138_loop_viewer_profiles_20261117.sql",
  "20261116224140_loop_watchlists_20261117.sql",
  "20261126221143_bridge_production_projects_dit_lifecycle.sql",
  "20261129000012_bridge_dit_physical_hdd_20261129.sql",
  "20261129000435_bridge_dit_hdd_evidence_retention_20261129.sql",
  "20261129205417_bridge_legal_evidence_vault.sql",
  "20261130111741_bridge_rights_evidence_vault_binding.sql",
  "20261204162229_bridge_distribution_interest_requests_20261204.sql",
  "20261204162232_bridge_production_operations_schema_parity_20261204.sql",
];

const actual = (await readdir(DIR)).filter((name) => name.endsWith(".sql")).sort();
const expectedSorted = [...EXPECTED].sort();
if (JSON.stringify(actual) !== JSON.stringify(expectedSorted)) {
  throw new Error(`Recovered migration allowlist mismatch. Expected ${EXPECTED.length} exact files, found: ${actual.join(", ")}`);
}

const pool = new Pool({ connectionString: DATABASE_URL, max: 1, connectionTimeoutMillis: 10000, ssl: false });
const client = await pool.connect();
const results = [];
try {
  const check = await client.query(`
    select
      current_database() as database_name,
      current_setting('server_version_num') as server_version_num,
      to_regclass('auth.users') is not null as auth_users_ready,
      to_regclass('public.bridge_titles') is not null as bridge_titles_ready,
      to_regclass('public.bridge_profiles') is not null as bridge_profiles_ready
  `);
  const state = check.rows[0];
  console.log("[testing-feature-replay] local disposable baseline", JSON.stringify(state));
  if (!state.auth_users_ready || !state.bridge_titles_ready || !state.bridge_profiles_ready) {
    throw new Error("Required local Supabase/Bridge baseline objects are missing");
  }

  // The recovered 20261130111741 Testing migration binds evidence to the
  // pre-existing bridge_rights_evidence table. The Production baseline does
  // not contain that Testing-only table, so establish its verified Testing
  // schema from a clearly separated disposable replay fixture first.
  const fixture = await readFile(FIXTURE, "utf8");
  const fixtureSql = fixture
    .replace(/^(?:(?:\\s*--[^\\n]*(?:\\n|$))|\\s)*begin\\s*;\\s*/i, "")
    .replace(/\\s*commit\\s*;\\s*$/i, "");
  try {
    await client.query("BEGIN");
    await client.query(fixtureSql);
    await client.query("COMMIT");
    const prerequisite = await client.query(
      "select to_regclass('public.bridge_rights_evidence') is not null as ready",
    );
    if (prerequisite.rows[0]?.ready !== true) {
      throw new Error("bridge_rights_evidence prerequisite was not created");
    }
    console.log("[testing-feature-replay] PASS disposable bridge_rights_evidence prerequisite fixture");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw new Error(`Testing replay prerequisite fixture failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  for (const name of EXPECTED) {
    const file = await readFile(join(DIR, name), "utf8");
    // The recovered source may carry its own top-level transaction wrapper.
    // Remove only the outer first/last wrapper so the runner can roll back a
    // failed migration atomically and continue testing independent candidates.
    const sql = file
      .replace(/^(?:(?:\s*--[^\n]*(?:\n|$))|\s)*begin\s*;\s*/i, "")
      .replace(/\s*commit\s*;\s*$/i, "");
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("COMMIT");
      results.push({ migration: name, result: "PASS" });
      console.log(`[testing-feature-replay] PASS ${name}`);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      const message = String(error?.message ?? error).replace(/[\r\n]+/g, " ").slice(0, 1200);
      results.push({ migration: name, result: "FAIL", error: message });
      console.error(`[testing-feature-replay] FAIL ${name}: ${message}`);
    }
  }
} finally {
  client.release();
  await pool.end();
}

const passed = results.filter((r) => r.result === "PASS").length;
const failed = results.filter((r) => r.result === "FAIL").length;
console.log("[testing-feature-replay] summary", JSON.stringify({ attempted: results.length, passed, failed, results }));
if (failed > 0) process.exitCode = 1;

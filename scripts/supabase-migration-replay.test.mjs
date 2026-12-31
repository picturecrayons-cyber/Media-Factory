import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const replayScript = fileURLToPath(
  new URL("./supabase-migration-replay.mjs", import.meta.url),
);
const replaySource = readFileSync(replayScript, "utf8");

test("local replay restores Production Bridge RLS on every public Bridge table", () => {
  assert.match(replaySource, /substring\(c\.relname from 1 for 7\) = 'bridge_'/);
  assert.match(replaySource, /alter table public\.%I enable row level security/);
  assert.match(replaySource, /rls_disabled_tables/);
  assert.match(replaySource, /rls_disabled_tables !== 0/);
});

test("core Bridge client policies are authenticated-only and identity/owner scoped", () => {
  for (const policy of [
    "bridge_profiles_self_select",
    "bridge_titles_owner_or_buyer_select",
    "bridge_identity_links_self_select",
    "bridge_buyer_title_access_self_select",
  ]) {
    assert.ok(replaySource.includes(policy), `missing core policy: ${policy}`);
  }
  assert.match(replaySource, /p\.polroles = ARRAY\[\(select oid from pg_roles where rolname = 'authenticated'\)\]/);
  assert.match(replaySource, /position\('auth\.uid\(\)' in coalesce\(pg_get_expr\(p\.polqual, p\.polrelid\), ''\)\) > 0/);
  assert.match(replaySource, /owner_scope_valid/);
  assert.match(replaySource, /authenticated_select/);
  assert.match(replaySource, /anon_select/);
});

const rejectedTargets = [
  ["hosted Supabase", "postgresql://postgres:secret@db.example.supabase.co:5432/postgres"],
  ["remote database IP", "postgresql://postgres:secret@203.0.113.10:5432/postgres"],
  ["local default port", "postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
  ["wrong local port", "postgresql://postgres:postgres@localhost:5432/postgres"],
  ["non-Postgres protocol", "https://localhost:55432/postgres"],
  ["local URL with query parameters", "postgresql://postgres:postgres@127.0.0.1:55432/postgres?sslmode=require"],
];

for (const [label, databaseUrl] of rejectedTargets) {
  test(`migration replay rejects ${label} before any database connection`, () => {
    const result = spawnSync(process.execPath, [replayScript], {
      encoding: "utf8",
      env: {
        ...process.env,
        SUPABASE_REPLAY_DATABASE_URL: databaseUrl,
      },
      timeout: 10_000,
    });

    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(
      result.stderr,
      /local Supabase Postgres at localhost:55432\/postgres; remote databases are forbidden/,
    );
    assert.doesNotMatch(result.stderr, /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
  });
}

test("post-snapshot candidate migrations remain separate from the historical 106-entry Production ledger", () => {
  assert.match(replaySource, /const EXPECTED_MIGRATIONS = 106/);
  assert.match(replaySource, /20261219180000_bridge_licence_schedule_fix\.sql/);
  assert.match(replaySource, /20261220100000_bridge_streaming_copy_kind\.sql/);
  assert.match(replaySource, /20261220160000_bridge_paid_plan_reference\.sql/);
  assert.match(replaySource, /20261229140000_bridge_business_enquiry_product_code\.sql/);
  assert.match(replaySource, /20261231002000_bridge_business_enquiry_product_code_repair\.sql/);
  assert.match(replaySource, /Post-snapshot candidates are deliberately replayed only after the exact/);
  assert.match(replaySource, /Candidate migrations were validated separately and are not part of the Production ledger/);
  assert.match(replaySource, /const paidPlanBaseName = "20261219160000_bridge_paid_plans\.sql"/);
  assert.match(replaySource, /Post-snapshot candidate schema verification failed/);
});

test("candidate SQL source checksums are pinned independently from the Production manifest", () => {
  for (const digest of [
    "482da64bcd4e3716ebc1b9943d0e3b2ff7699913aeb9e147a9ee4e7afaf3d881",
    "53b5018f3d493e61da5e4c64cfcf56e5e783486daf13187ccb5599fd292d2592",
    "9ffd4b6ff403d0bf1f1f3e5e7e06ad3319ea777732b3e72077579da9475aa53d",
    "a73a11bfa420e2737f8673bafbf0ccb6efbe89c951da640b2d538fbd6bf31330",
    "6ba5b5f6b8f34e677e8f1cd079ab00772f72f9f6924ad71d28f2556a8f81d533",
    "c1732589fd47f89e5b20636dca9926271fececbe81b3d9de7336f654f19aabb0",
    "4d5a3451c653d5277b22f5e9c84d68307957c2dd7498d9fa4a7542e95a058913",
  ]) {
    assert.ok(replaySource.includes(digest), `missing candidate source digest: ${digest}`);
  }
});

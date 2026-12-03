import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const replayScript = fileURLToPath(
  new URL("./supabase-migration-replay.mjs", import.meta.url),
);
const replaySource = readFileSync(replayScript, "utf8");
const catalogueSource = readFileSync(
  new URL("../src/lib/bridge/public-catalog.ts", import.meta.url),
  "utf8",
);
const visibilityMigration = readFileSync(
  new URL("../supabase/migrations/20261203133000_bridge_public_catalogue_visibility_helper.sql", import.meta.url),
  "utf8",
);
const enquiryMigration = readFileSync(
  new URL("../supabase/migrations/20261203140000_bridge_catalogue_enquiry_intake.sql", import.meta.url),
  "utf8",
);


test("local replay restores Production Bridge RLS on every public Bridge table", () => {
  assert.match(replaySource, /substring\(c\.relname from 1 for 7\) = 'bridge_'/);
  assert.match(replaySource, /alter table public\.%I enable row level security/);
  assert.match(replaySource, /rls_disabled_tables/);
  assert.match(replaySource, /rls_disabled_tables !== 0/);
});

test("public catalogue calls the authoritative boolean gate without interpolating SQL fragments", () => {
  assert.match(catalogueSource, /public\\.bridge_public_catalogue_visibility\\(t\\.id\\) is true/);
  assert.doesNotMatch(catalogueSource, /PUBLIC_VISIBILITY_SQL/);
  assert.doesNotMatch(catalogueSource, /bridge_business_enquiries/);
  assert.doesNotMatch(catalogueSource, /lc\\.rights_grant_id/);
});

test("public visibility binds approved legal evidence to the exact active rights grant", () => {
  assert.match(visibilityMigration, /record_classification = 'PRODUCTION'/);
  assert.match(visibilityMigration, /lc\\.evidence @> jsonb_build_array\\(jsonb_build_object\\('grantId', rg\\.id::text\\)\\)/);
  assert.match(visibilityMigration, /bridge_title_controls/);
  assert.match(visibilityMigration, /bridge_destination_packages/);
});

test("buyer catalogue enquiry migration extends the existing inbox, not a parallel table", () => {
  assert.match(enquiryMigration, /alter table public\\.bridge_enquiries/);
  assert.match(enquiryMigration, /submitter_user_id/);
  assert.match(enquiryMigration, /title_id/);
  assert.doesNotMatch(enquiryMigration, /create table/i);
  assert.match(enquiryMigration, /revoke all privileges.*anon, authenticated/s);
});

test("catalogue enquiry inbox is extended in place and remains server-write-only", () => {
  assert.match(replaySource, /20261203140000_bridge_catalogue_enquiry_intake\.sql/);
  assert.match(replaySource, /create table public\.bridge_enquiries/);
  assert.match(replaySource, /bridge_enquiries/);
  assert.match(replaySource, /authenticated_insert/);
  assert.match(replaySource, /service_insert/);
  assert.match(replaySource, /canonical Bridge enquiry inbox is RLS-protected and server-write-only/);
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

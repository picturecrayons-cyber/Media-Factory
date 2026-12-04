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


test("Buyer inquiry migration is additive, consent-required, and server-only", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261204140000_bridge_buyer_inquiry_intake.sql", import.meta.url), "utf8");
  assert.ok(migration.includes("create table if not exists public.bridge_buyer_inquiries"));
  assert.ok(migration.includes("contact_consent boolean not null"));
  assert.ok(migration.includes("check (contact_consent = true)"));
  assert.ok(migration.includes("consent_version text not null"));
  assert.ok(migration.includes("consent_at timestamptz not null"));
  assert.ok(migration.includes("revoke all on table public.bridge_buyer_inquiries from public, anon, authenticated"));
  assert.ok(migration.includes("grant all on table public.bridge_buyer_inquiries to service_role"));
  assert.ok(migration.includes("create policy deny_client_access"));
  assert.ok(replaySource.includes("EXPECTED_MIGRATIONS = 73"));
  assert.ok(replaySource.includes("20261204140000_bridge_buyer_inquiry_intake.sql"));
});

test("title classification migration preserves unknown records and adds a nullable explicit field", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261204150000_bridge_title_record_classification.sql", import.meta.url), "utf8");
  assert.ok(migration.includes("add column if not exists record_classification text"));
  assert.ok(migration.includes("record_classification is null"));
  assert.ok(migration.includes("CUSTOMER"));
  assert.ok(migration.includes("TEST"));
  assert.ok(replaySource.includes("EXPECTED_MIGRATIONS = 73"));
  assert.ok(replaySource.includes("20261204150000_bridge_title_record_classification.sql"));
});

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

test("Loop licence approval requires independent Legal evidence acceptance before distinct Super Admin approval", () => {
  const migrationName = "20261213090000_bridge_independent_legal_super_admin_approval.sql";
  const migrationSource = readFileSync(
    new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
    "utf8",
  );
  assert.ok(replaySource.includes(migrationName), "independent approval migration must be replayed in the isolated database");
  assert.match(replaySource, /bridge_enforce_separate_super_admin_license_approval/);
  assert.match(replaySource, /bridge_enforce_legal_case_reviewer_independence/);
  assert.match(replaySource, /legal_case_reviewer_trigger_enabled/);
  assert.match(replaySource, /final_approval_trigger_enabled/);
  assert.match(replaySource, /public_catalog_enforces_independent_approval/);
  assert.match(migrationSource, /reviewer_role is distinct from 'legal_reviewer'/);
  assert.match(migrationSource, /approver_role is distinct from 'super_admin'/);
  assert.match(migrationSource, /reviewer_email_verified is distinct from true/);
  assert.match(migrationSource, /approver_email_verified is distinct from true/);
  assert.match(migrationSource, /r\.reviewer_user_id <> new\.approved_by::text/);
  assert.match(migrationSource, /bridge_title_license_separate_super_admin_approval/);
  assert.match(migrationSource, /bridge_legal_case_reviewer_independence/);
  assert.match(migrationSource, /Only a verified Legal Reviewer may record a legal case decision/);
  assert.match(migrationSource, /lc\.reviewed_by <> new\.approved_by::text/);
  assert.match(migrationSource, /ACCEPTED_AS_EVIDENCE/);
  assert.match(migrationSource, /OWNERSHIP_CHAIN_OF_TITLE/);
});


test("HLS registry candidate migration is replayed locally with server-only RLS and immutability checks", () => {
  const migrationName = "20261217100000_bridge_loop_hls_package_resource_registry.sql";
  const migrationSource = readFileSync(
    new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
    "utf8",
  );
  assert.ok(replaySource.includes(migrationName), "HLS registry migration must be replayed in the isolated database");
  assert.match(replaySource, /hlsRegistryGate/);
  assert.match(replaySource, /hls_triggers_enabled/);
  assert.match(replaySource, /hls_functions_server_only/);
  assert.match(migrationSource, /bridge_guard_hls_package_immutability/);
  assert.match(migrationSource, /bridge_guard_hls_resource_immutability/);
  assert.match(migrationSource, /revoked_at timestamptz/);
  assert.ok(migrationSource.includes("revoked_by text references public.bridge_profiles(user_id)"));
  assert.match(migrationSource, /revocation_reason text/);
  assert.match(migrationSource, /READY HLS packages permit only an audited READY to REVOKED transition/);
  assert.ok(migrationSource.includes("new.revoked_by is null"));
  assert.ok(migrationSource.includes("new.revocation_reason is null"));
  assert.match(migrationSource, /REVOKED HLS packages are immutable/);
  assert.ok(migrationSource.includes("revoke all on table public.bridge_hls_package_resources from public, anon, authenticated;"));
});

test("HLS Primary-only playback candidate remains outside the historical Production ledger", () => {
  const migrationName = "20261218120000_bridge_hls_primary_only_playback.sql";
  const migrationSource = readFileSync(
    new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
    "utf8",
  );
  assert.ok(replaySource.includes(migrationName), "Primary-only HLS migration must be classified as a candidate");
  assert.match(migrationSource, /OCI Primary object read-back evidence/);
  assert.match(migrationSource, /recovery_bucket is null/);
  assert.match(migrationSource, /primary_bucket <> recovery_bucket/);
});

test("Preview-only Investor Access enquiry migration is locally replayed and verified as server-only", () => {
  const migrationName = "20261214133000_bridge_business_enquiries_service_availability.sql";
  const migrationSource = readFileSync(
    new URL(`../supabase/migrations/${migrationName}`, import.meta.url),
    "utf8",
  );
  assert.ok(replaySource.includes(migrationName), "Preview-only migration must be tested in the isolated database");
  assert.match(replaySource, /applied Preview-only/);
  assert.match(replaySource, /previewEnquiryGate/);
  assert.match(replaySource, /investor_category_supported/);
  assert.match(replaySource, /investor_access_type_supported/);
  assert.match(migrationSource, /'INVESTOR'/);
  assert.match(migrationSource, /'INVESTOR_ACCESS'/);
});

test("emergency HLS revocation is Super Admin-only, reasoned, transactional and audited", () => {
  const actionSource = readFileSync(
    new URL("../src/lib/bridge/dit-agent.ts", import.meta.url),
    "utf8",
  );
  assert.match(actionSource, /export const revokeHlsPackage = createServerFn/);
  assert.match(actionSource, /assertPermission\(actor, "loop\.revoke"\)/);
  assert.match(actionSource, /actor\.internalRole !== "super_admin"/);
  assert.match(actionSource, /reason: z\.string\(\)\.trim\(\)\.min\(12\)/);
  assert.match(actionSource, /for update/);
  assert.match(actionSource, /status = 'REVOKED', revoked_at = now\(\), revoked_by/);
  assert.match(actionSource, /hls\.package_emergency_revoked/);
  assert.match(actionSource, /'bridge_hls_package'/);
});

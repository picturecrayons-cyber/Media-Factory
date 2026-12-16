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


test("Sales role migration is isolated, explicit and preserves existing role rows", () => {
  const migration = readFileSync(
    fileURLToPath(new URL("../supabase/migrations/20261216100000_bridge_sales_role.sql", import.meta.url)),
    "utf8",
  );
  assert.match(migration, /drop constraint if exists bridge_profiles_internal_role_chk/i);
  assert.match(migration, /'sales'/);
  assert.match(migration, /internal_role is null/i);
  assert.doesNotMatch(migration, /update\s+public\.bridge_profiles/i);
  assert.doesNotMatch(migration, /grant\s+/i);
  assert.ok(replaySource.includes("20261216100000_bridge_sales_role.sql"));
});

test("Sales role is granted only commercial lead, pipeline and revenue-read capabilities", () => {
  const types = readFileSync(fileURLToPath(new URL("../src/lib/bridge/types.ts", import.meta.url)), "utf8");
  const rbac = readFileSync(fileURLToPath(new URL("../src/lib/bridge/rbac.ts", import.meta.url)), "utf8");
  const salesBlock = rbac.match(/  sales: \[([\s\S]*?)\n  \],/);
  assert.ok(salesBlock, "Sales permission block must exist");
  for (const permission of ["sales.leads.read", "sales.leads.manage", "sales.pipeline.read", "sales.revenue.read", "title.read_catalog"]) {
    assert.ok(salesBlock[1].includes(permission), `missing ${permission}`);
    assert.ok(types.includes(permission), `permission not registered: ${permission}`);
  }
  for (const forbidden of ["title.qc_review", "title.rights_review", "title.license", "title.approve", "finance.configure", "finance.record_settlement", "users.invite_internal", "loop.publish", "loop.revoke", "loop.certify_playback", "service.fulfill"]) {
    assert.ok(!salesBlock[1].includes(forbidden), `Sales must not receive ${forbidden}`);
  }
});


test("Loop TVOD ledger migration is idempotent, title-mapped and service-role-only", () => {
  const migration = readFileSync(
    fileURLToPath(new URL("../supabase/migrations/20261216103000_bridge_loop_tvod_revenue_ledger.sql", import.meta.url)),
    "utf8",
  );
  assert.match(migration, /bridge_record_loop_tvod_revenue/i);
  assert.match(migration, /loop_tvod_orders/i);
  assert.match(migration, /bridge_financial_ledger/i);
  assert.match(migration, /idempotency_key/i);
  assert.match(migration, /razorpay_refund_id/i);
  assert.match(migration, /refunds exceed captured order amount/i);
  assert.match(migration, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function[\s\S]*to service_role/i);
  assert.doesNotMatch(migration, /loop_user_tvod_entitlements\s+set/i);
  assert.ok(replaySource.includes("20261216103000_bridge_loop_tvod_revenue_ledger.sql"));
});


test("Hostinger inbound CRM migration links metadata without storing full email bodies", () => {
  const migration = readFileSync(
    fileURLToPath(new URL("../supabase/migrations/20261216104500_bridge_hostinger_mail_to_sales_crm.sql", import.meta.url)),
    "utf8",
  );
  assert.match(migration, /provider_message_id text/i);
  assert.match(migration, /enquiry_id text/i);
  assert.match(migration, /references public\.bridge_business_enquiries\(id\)/i);
  assert.match(migration, /processing_status/i);
  assert.match(migration, /unique index/i);
  assert.match(migration, /full email content remains in Hostinger/i);
  assert.ok(replaySource.includes("20261216104500_bridge_hostinger_mail_to_sales_crm.sql"));
});

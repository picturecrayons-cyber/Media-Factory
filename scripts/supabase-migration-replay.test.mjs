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
  assert.ok(replaySource.includes("p.polroles = ARRAY[(select oid from pg_roles where rolname = 'authenticated')]"));
  assert.ok(replaySource.includes("position('auth.uid()' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0"));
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

const legalMigration = readFileSync(new URL("../supabase/migrations/20261123170000_bridge_legal_acceptances.sql", import.meta.url), "utf8");
const serviceMigration = readFileSync(new URL("../supabase/migrations/20261123190000_bridge_service_request_workflow.sql", import.meta.url), "utf8");
const siteContentSource = readFileSync(new URL("../src/lib/bridge/site-content.ts", import.meta.url), "utf8");
const homepageSource = readFileSync(new URL("../src/routes/index.tsx", import.meta.url), "utf8");

test("canonical Preview candidate replays legal acceptance and service workflow migrations", () => {
  for (const migration of [
    "20261123170000_bridge_legal_acceptances.sql",
    "20261123190000_bridge_service_request_workflow.sql",
  ]) assert.ok(replaySource.includes(migration), `candidate replay missing ${migration}`);
  assert.match(legalMigration, /deny_browser_access/);
  assert.match(serviceMigration, /ON DELETE RESTRICT/);
  assert.match(serviceMigration, /FOR UPDATE/);
  assert.match(serviceMigration, /SET search_path TO 'pg_catalog', 'public'/);
  assert.match(serviceMigration, /deny_browser_access/);
});

const financeMigration = readFileSync(new URL("../supabase/migrations/20261123200000_bridge_title_finance_and_reconciliation.sql", import.meta.url), "utf8");
const storyReviewMigrationSource = readFileSync(new URL("../supabase/migrations/20261123190000_bridge_service_request_workflow.sql", import.meta.url), "utf8");

test("canonical Preview candidate replays finance, reconciliation and Story Concept review tables", () => {
  assert.ok(replaySource.includes("20261123200000_bridge_title_finance_and_reconciliation.sql"));
  for (const table of [
    "bridge_title_owner_interests","bridge_investment_agreements","bridge_licensing_receipts",
    "bridge_licensing_allocations","bridge_finance_reconciliations","bridge_finance_reconciliation_items",
  ]) assert.ok(financeMigration.includes(`public.${table}`), `missing finance table ${table}`);
  assert.match(financeMigration, /revoke all/i);
  assert.match(financeMigration, /create policy .*_deny_client/i);
  assert.ok(financeMigration.includes("using(false) with check(false)"));
  assert.match(storyReviewMigrationSource, /bridge_story_concept_review_events/);
  assert.match(storyReviewMigrationSource, /bridge_story_concept_notifications/);
});


const relationshipMigration = readFileSync(new URL("../supabase/migrations/20261204140000_unified_title_relationship_register.sql", import.meta.url), "utf8");

test("unified title relationship candidate replays against an empty, server-only legal-evidence baseline", () => {
  assert.ok(replaySource.includes("20261204140000_unified_title_relationship_register.sql"));
  assert.match(replaySource, /create table if not exists public\.bridge_legal_evidence_documents/);
  assert.match(replaySource, /deny_browser_access/);
  assert.match(relationshipMigration, /bridge_title_relationships_guard/);
  assert.match(relationshipMigration, /Only an independent Legal Reviewer may decide another party relationship claim/);
  assert.match(relationshipMigration, /bridge_title_relationship_events_immutable/);
  assert.match(relationshipMigration, /No existing title owner is rewritten/);
});

const ownerPackageMigration = readFileSync(new URL("../supabase/migrations/20261204170000_bridge_immutable_owner_submission_packages.sql", import.meta.url), "utf8");
const ownerSubmissionSource = readFileSync(new URL("../src/lib/bridge/owner-submission-intake.ts", import.meta.url), "utf8");
const creatorEvidenceSource = readFileSync(new URL("../src/lib/bridge/creator-documents.ts", import.meta.url), "utf8");

test("owner submissions are immutable versioned packages with append-only review events", () => {
  assert.ok(replaySource.includes("20261204170000_bridge_immutable_owner_submission_packages.sql"));
  assert.match(ownerPackageMigration, /drop constraint if exists bridge_title_owner_submissions_title_id_key/i);
  assert.match(ownerPackageMigration, /unique index if not exists bridge_title_owner_submissions_title_version_uidx/i);
  assert.match(ownerPackageMigration, /package_snapshot jsonb/i);
  assert.match(ownerPackageMigration, /before update or delete on public\.bridge_title_owner_submissions/i);
  assert.match(ownerPackageMigration, /legacyReconstruction', true/i);
  assert.match(ownerSubmissionSource, /packageVersion = Number\(latest\[0\]\?\.package_version \?\? 0\) \+ 1/);
  assert.match(ownerSubmissionSource, /package_snapshot/);
  assert.match(ownerSubmissionSource, /submission_id, package_version/);
  assert.doesNotMatch(ownerSubmissionSource, /on conflict \(title_id\) do update/i);
  assert.doesNotMatch(ownerSubmissionSource, /update bridge_title_owner_submissions/i);
});

test("linked legal evidence is restricted to Legal Reviewer, Super Admin, and the uploader's own documents", () => {
  assert.match(creatorEvidenceSource, /canReadLinkedTitleEvidence\(actor\)/);
  assert.match(creatorEvidenceSource, /canDownloadCreatorDocument\(actor, doc\)/);
  assert.match(creatorEvidenceSource, /d\.owner_user_id=\$\{actor\.userId\}/);
  assert.match(creatorEvidenceSource, /d\.owner_organization_id=\$\{actor\.organizationId \?\? null\}/);
});


test("package snapshot history is available only through the reviewer-scoped endpoint", () => {
  assert.match(ownerSubmissionSource, /listOwnerSubmissionPackageHistory/);
  assert.match(ownerSubmissionSource, /actor\.internalRole !== "super_admin" && actor\.internalRole !== "legal_reviewer"/);
  assert.match(ownerSubmissionSource, /where s\.title_id = \$\{title\.id\}/);
  assert.match(ownerSubmissionSource, /package_snapshot/);
});


test("title relationship migration uses canonical Production private helpers", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261204140000_unified_title_relationship_register.sql", import.meta.url), "utf8");
  assert.doesNotMatch(migration, /bridge_private\./);
  assert.match(migration, /private\.bridge_current_user_id\(\)/);
  assert.match(migration, /private\.bridge_claim_review_actor_role\(\)/);
  assert.match(migration, /private\.bridge_is_title_owner\(/);
});


test("Studio operations schema is server-only and reconciles Testing project, schedule and invite tables", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261205090000_bridge_studio_operations_workspace.sql", import.meta.url), "utf8");
  for (const table of [
    "bridge_production_projects",
    "bridge_production_schedule_events",
    "bridge_studio_invites",
  ]) {
    assert.match(migration, new RegExp("create table if not exists public\\." + table));
    assert.match(migration, new RegExp("alter table public\\.%I enable row level security"));
  }
  assert.match(migration, /force row level security/);
  assert.match(migration, /revoke all on table public\.%I from public, anon, authenticated/);
  assert.match(migration, /deny_browser_access/);
  assert.match(migration, /token_hash char\(64\) not null unique/);
  assert.match(migration, /membership_role in \('admin','producer','dit','member'\)/);
  assert.match(migration, /ends_at > starts_at/);
});


test("local replay reconstructs the canonical Production title-owner helper", () => {
  assert.match(replaySource, /private\.bridge_is_title_owner\(p_title_id text\)/);
  assert.match(replaySource, /l\.auth_user_id = \(select auth\.uid\(\)\)/);
  assert.match(replaySource, /grant execute on function private\.bridge_is_title_owner\(text\) to authenticated, service_role/);
});


const governancePreflightMigration = readFileSync(new URL("../supabase/migrations/20261202100000_bridge_founder_super_admin_identity_preflight.sql", import.meta.url), "utf8");
const classificationMigration = readFileSync(new URL("../supabase/migrations/20261203000000_bridge_studio_title_fixture_classification.sql", import.meta.url), "utf8");

test("founder identity preflight is non-mutating and preserves the existing Super Admin", () => {
  assert.ok(replaySource.includes("20261202100000_bridge_founder_super_admin_identity_preflight.sql"));
  assert.ok(replaySource.includes("FOUNDER_REPLAY_FIXTURE_EMAIL"));
  assert.ok(replaySource.includes("ADMIN_REPLAY_FIXTURE_EMAIL"));
  assert.match(replaySource, /founder_role_unchanged/);
  assert.match(replaySource, /existing_admin_preserved/);
  assert.match(replaySource, /unexpected_role_grants/);
  assert.ok(governancePreflightMigration.includes("select count(*) into v_founder_count"));
  assert.ok(!governancePreflightMigration.toLowerCase().includes("update public.bridge_profiles"));
  assert.ok(!governancePreflightMigration.toLowerCase().includes("insert into public.bridge_profiles"));
  assert.ok(!governancePreflightMigration.toLowerCase().includes("delete from public.bridge_profiles"));
});

test("title classification migration adds metadata without changing title ownership or release state", () => {
  assert.ok(replaySource.includes("20261203000000_bridge_studio_title_fixture_classification.sql"));
  assert.match(classificationMigration, /record_classification/);
  assert.match(classificationMigration, /TEST/);
  assert.match(classificationMigration, /UNCLASSIFIED/);
  assert.doesNotMatch(classificationMigration, /update\\s+public\\.bridge_titles\\s+set\\s+owner_user_id/i);
  assert.doesNotMatch(classificationMigration, /update\\s+public\\.bridge_titles\\s+set\\s+owner_organization_id/i);
  assert.doesNotMatch(classificationMigration, /bridge_rights_grants|qc_review|loop_publications/i);
  assert.match(replaySource, /Explicit TEST classification did not isolate Studio-visible titles/);
});


const legalSubmissionSource = readFileSync(new URL("../src/lib/bridge/ownership-legal-submission.ts", import.meta.url), "utf8");
const serviceRequestsSource = readFileSync(new URL("../src/lib/bridge/service-requests.ts", import.meta.url), "utf8");
const serviceRevenueSource = readFileSync(new URL("../src/lib/bridge/service-revenue.ts", import.meta.url), "utf8");
const integrationHealthSource = readFileSync(new URL("../src/lib/bridge/integration-health.ts", import.meta.url), "utf8");
const userManagementSource = readFileSync(new URL("../src/lib/bridge/user-management.ts", import.meta.url), "utf8");

test("privileged Super Admin queues and financial actions require AAL2", () => {
  for (const source of [
    ownerSubmissionSource,
    legalSubmissionSource,
    creatorEvidenceSource,
    serviceRequestsSource,
    serviceRevenueSource,
    integrationHealthSource,
    userManagementSource,
  ]) assert.ok(source.includes("assertAal2BearerToken"), "missing AAL2 enforcement in a privileged module");
  assert.ok(ownerSubmissionSource.includes("requireSuperAdminAal2"));
  assert.ok(integrationHealthSource.includes('actor.internalRole !== "super_admin"'));
});

const buyerScreeningMigration = readFileSync(
  new URL("../supabase/migrations/20261206120000_bridge_buyer_screening_requests.sql", import.meta.url),
  "utf8",
);

test("Buyer screening requests are idempotent, audited workflow records with no browser access", () => {
  assert.ok(replaySource.includes("20261206120000_bridge_buyer_screening_requests.sql"));
  assert.match(buyerScreeningMigration, /unique \(buyer_user_id, idempotency_key\)/i);
  assert.match(buyerScreeningMigration, /enable row level security/i);
  assert.match(buyerScreeningMigration, /force row level security/i);
  assert.match(buyerScreeningMigration, /revoke all privileges.*anon, authenticated/i);
  assert.match(buyerScreeningMigration, /deny_browser_access/i);
  assert.match(buyerScreeningMigration, /organization_type in \('creator', 'studio', 'buyer', 'internal'\)/i);
  assert.match(buyerScreeningMigration, /decisions are audited and do not create licensing rights or entitlements/i);
});

const confidentialReviewMigration = readFileSync(new URL("../supabase/migrations/20261207100000_bridge_confidential_review_rls.sql", import.meta.url), "utf8");

test("confidential QC, Legal and rights evidence RLS excludes owner and buyer identities", () => {
  assert.ok(replaySource.includes("20261207100000_bridge_confidential_review_rls.sql"));
  assert.match(confidentialReviewMigration, /private\.bridge_current_internal_role\(\)/);
  assert.match(confidentialReviewMigration, /'qc_reviewer', 'admin', 'super_admin'/);
  assert.match(confidentialReviewMigration, /'legal_reviewer', 'admin', 'super_admin'/);
  assert.doesNotMatch(confidentialReviewMigration, /bridge_can_read_title/);
  assert.match(confidentialReviewMigration, /drop policy if exists deny_browser_access on public\\.bridge_qc_cases/i);
  assert.match(confidentialReviewMigration, /drop policy if exists deny_browser_access on public\\.bridge_legal_cases/i);
  assert.match(confidentialReviewMigration, /drop policy if exists deny_browser_access on public\\.bridge_rights_grants/i);
  assert.match(confidentialReviewMigration, /for select to authenticated/i);
});

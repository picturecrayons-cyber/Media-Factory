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

const carouselMigration = readFileSync(new URL("../supabase/migrations/20261123120000_bridge_homepage_carousel.sql", import.meta.url), "utf8");
const legalMigration = readFileSync(new URL("../supabase/migrations/20261123170000_bridge_legal_acceptances.sql", import.meta.url), "utf8");
const serviceMigration = readFileSync(new URL("../supabase/migrations/20261123190000_bridge_service_request_workflow.sql", import.meta.url), "utf8");
const siteContentSource = readFileSync(new URL("../src/lib/bridge/site-content.ts", import.meta.url), "utf8");
const homepageSource = readFileSync(new URL("../src/routes/index.tsx", import.meta.url), "utf8");

test("canonical Preview candidate replays CMS, legal acceptance and service workflow migrations", () => {
  for (const migration of [
    "20261123120000_bridge_homepage_carousel.sql",
    "20261123170000_bridge_legal_acceptances.sql",
    "20261123190000_bridge_service_request_workflow.sql",
  ]) assert.ok(replaySource.includes(migration), `candidate replay missing ${migration}`);
  assert.match(carouselMigration, /ADD COLUMN IF NOT EXISTS carousel_slides/);
  assert.match(carouselMigration, /jsonb_array_length\(carousel_slides\) <= 5/);
  assert.match(legalMigration, /deny_browser_access/);
  assert.match(serviceMigration, /ON DELETE RESTRICT/);
  assert.match(serviceMigration, /FOR UPDATE/);
  assert.match(serviceMigration, /SET search_path TO 'pg_catalog', 'public'/);
  assert.match(serviceMigration, /deny_browser_access/);
});

test("homepage partner presentation uses the verified Loop logo and does not add unverified partner marks", () => {
  assert.match(siteContentSource, /actor\.internalRole !== "super_admin"/);
  assert.equal(homepageSource.includes("\\\\n            <Link"), false);
  assert.match(homepageSource, /Distribution & Technology Partners/);
  assert.ok(homepageSource.includes('src="/brand/crayons-loop-logo.png"'));
  assert.match(homepageSource, /alt="Crayons Loop"/);
  assert.match(homepageSource, /Streaming Technology Partner/);
  assert.doesNotMatch(homepageSource, /official partner marks will appear/i);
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
  assert.match(migration, /private\.bridge_current_internal_role\(\)/);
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


const identityPolicyMigration = readFileSync(new URL("../supabase/migrations/20261206014651_bridge_identity_policy_helpers_20261206.sql", import.meta.url), "utf8");

test("Bridge identity-link table remains server-only while self-read RLS uses the hardened identity helper", () => {
  const normalizedMigration = identityPolicyMigration.toLowerCase();
  assert.ok(normalizedMigration.includes("revoke all on table public.bridge_loop_identity_links from public, anon, authenticated"));
  assert.ok(normalizedMigration.includes("using (user_id = bridge_private.current_user_id())"));
  assert.ok(normalizedMigration.includes("using (buyer_user_id = bridge_private.current_user_id())"));
  assert.ok(!normalizedMigration.includes("from public.bridge_loop_identity_links"));
  assert.ok(replaySource.includes("20261206014651_bridge_identity_policy_helpers_20261206.sql"));
});


const storyCheckoutMigration = readFileSync(new URL("../supabase/migrations/20261206030000_bridge_story_concept_checkout_schema.sql", import.meta.url), "utf8");
const storyCheckoutSource = readFileSync(new URL("../src/lib/bridge/story-concept-checkout.ts", import.meta.url), "utf8");
const storyConceptApiSource = readFileSync(new URL("../src/lib/bridge/story-concept-api.ts", import.meta.url), "utf8");
const storyConceptFormSource = readFileSync(new URL("../src/components/bridge/story-concept-form.tsx", import.meta.url), "utf8");
const storyConceptPricingSource = readFileSync(new URL("../src/lib/bridge/story-concept-pricing.ts", import.meta.url), "utf8");

test("paid Story / Concept checkout is included in disposable replay and remains fail-closed", () => {
  assert.ok(replaySource.includes("20261206030000_bridge_story_concept_checkout_schema.sql"));
  assert.ok(replaySource.includes("public.bridge_story_concept_checkout_intents"));
  assert.ok(replaySource.includes("Story / Concept checkout intents must remain server-only"));
  assert.ok(replaySource.includes("Story / Concept service rate must be ₹1,499 before GST"));
  assert.match(storyCheckoutMigration, /create table if not exists public\.bridge_story_concept_checkout_intents/);
  assert.match(storyCheckoutMigration, /alter table public\.bridge_story_concept_checkout_intents enable row level security/);
  assert.match(storyCheckoutMigration, /drop policy if exists deny_browser_access on public\.bridge_story_concept_review_events;[\s\S]*create policy deny_browser_access[\s\S]*using \(false\) with check \(false\);[\s\S]*drop policy if exists deny_browser_access on public\.bridge_story_concept_notifications;[\s\S]*create policy deny_browser_access[\s\S]*using \(false\) with check \(false\);/i);
  assert.match(storyCheckoutMigration, /revoke all on public\.bridge_story_concept_checkout_intents from public,anon,authenticated/i);
  assert.match(storyCheckoutMigration, /base_price_paise=149900/);
  assert.doesNotMatch(storyCheckoutMigration, /insert into public\.bridge_tax_rates/i);
  assert.match(storyCheckoutSource, /verifyRazorpaySignature/);
  assert.match(storyCheckoutSource, /captured\.status !== "captured"/);
  assert.match(storyCheckoutSource, /captured\.amount !== Number\(item\.total_paise\)/);
  assert.match(storyCheckoutSource, /STORY_CONCEPT_SERVICE_CODE/);
  assert.match(storyCheckoutSource, /on conflict\(idempotency_key\) where idempotency_key is not null do nothing/i);
  assert.match(storyCheckoutSource, /no active rate exists|GST rate is not configured/i);
  assert.match(storyConceptApiSource, /payment_status = 'PAID'/);
  assert.match(storyConceptApiSource, /written decision of at least 8 characters/i);
  assert.match(storyConceptFormSource, /createStoryConceptPaymentOrder/);
  assert.match(storyConceptFormSource, /verifyStoryConceptPayment/);
  assert.match(storyConceptPricingSource, /149900/);
});

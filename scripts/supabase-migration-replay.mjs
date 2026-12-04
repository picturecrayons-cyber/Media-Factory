#!/usr/bin/env node
/**
 * Replay the recovered Supabase Production migration source against a fresh,
 * local Supabase stack. This never connects to the Production or staging DB.
 *
 * The historical StreamVista Studio owner mapping migration requires one
 * verified, unmapped Studio profile. Inject a synthetic fixture only in this
 * disposable replay database, in the same transaction as that migration.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(SCRIPT_DIR, "../supabase/migrations");
const DATABASE_URL = process.env.SUPABASE_REPLAY_DATABASE_URL?.trim();
const EXPECTED_MIGRATIONS = 70;
const FIXTURE_MIGRATION =
  "20261113090535_map_verified_streamvista_studio_owner_20261113.sql";
const FIXTURE_USER_ID = "bridge-migration-replay-fixture";
const FIXTURE_EMAIL = "bridge-migration-replay@example.invalid";

if (!DATABASE_URL) {
  throw new Error("SUPABASE_REPLAY_DATABASE_URL is required");
}

// The replay runner must never be able to connect to a hosted database.
// Limit it to the standard local Supabase Postgres endpoint only.
let replayUrl;
try {
  replayUrl = new URL(DATABASE_URL);
} catch {
  throw new Error("SUPABASE_REPLAY_DATABASE_URL must be a valid local PostgreSQL URL");
}
const localReplayHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
if (
  !["postgres:", "postgresql:"].includes(replayUrl.protocol) ||
  !localReplayHosts.has(replayUrl.hostname) ||
  replayUrl.port !== "55432" ||
  replayUrl.pathname !== "/postgres" ||
  decodeURIComponent(replayUrl.username) !== "postgres" ||
  replayUrl.search !== "" ||
  replayUrl.hash !== ""
) {
  throw new Error(
    "Migration replay is restricted to local Supabase Postgres at localhost:55432/postgres; remote databases are forbidden",
  );
}

const allMigrationNames = (await readdir(MIGRATIONS_DIR))
  .filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/.test(name))
  .sort((a, b) => a.localeCompare(b));

// The owner-submission migration is a new PR candidate, not part of the
// recovered Production migration ledger. Replay the 70 ledger files first,
// then apply this candidate only to the disposable local replay database.
const candidateMigrations = new Set([
  "20261123120000_bridge_homepage_carousel.sql",
  "20261123170000_bridge_legal_acceptances.sql",
  "20261123190000_bridge_service_request_workflow.sql",
  "20261123200000_bridge_title_finance_and_reconciliation.sql",
  "20261123220000_bridge_owner_submission_intake_only.sql",
  "20261204113643_harden_dit_trigger_search_path.sql",
  "20261204140000_unified_title_relationship_register.sql",
  "20261204170000_bridge_immutable_owner_submission_packages.sql",
  "20261204190000_bridge_creator_ownership_legal_submissions.sql",
]);
const candidateNames = allMigrationNames.filter((name) => candidateMigrations.has(name));
const names = allMigrationNames.filter((name) => !candidateMigrations.has(name));
if (candidateNames.length !== candidateMigrations.size) {
  throw new Error(
    `Expected ${candidateMigrations.size} candidate migrations; found ${candidateNames.length}`,
  );
}

if (names.length !== EXPECTED_MIGRATIONS) {
  throw new Error(
    `Expected ${EXPECTED_MIGRATIONS} versioned migrations; found ${names.length}`,
  );
}
if (new Set(names).size !== names.length) {
  throw new Error("Duplicate migration filenames detected");
}

const manifestPath = resolve(
  SCRIPT_DIR,
  "../docs/release/bridge-supabase-migration-reconciliation-2026-11-16.md",
);
const manifest = await readFile(manifestPath, "utf8");
const manifestRows = new Map();
for (const line of manifest.split(String.fromCharCode(10))) {
  const cells = line.split("|").map((cell) => cell.trim());
  if (cells.length !== 6) continue;
  const [, version, migrationName, byteText, hashText] = cells;
  if (version.length !== 14 || [...version].some((char) => char < "0" || char > "9")) continue;
  const sha256 = hashText.startsWith("`") && hashText.endsWith("`")
    ? hashText.slice(1, -1)
    : hashText;
  if (sha256.length !== 64 || [...sha256].some((char) => !"0123456789abcdef".includes(char))) {
    throw new Error(`Invalid SHA-256 entry for ${version}`);
  }
  const bytes = Number(byteText);
  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new Error(`Invalid byte count for ${version}`);
  }
  manifestRows.set(`${version}_${migrationName}.sql`, { bytes, sha256 });
}
if (manifestRows.size !== EXPECTED_MIGRATIONS) {
  throw new Error(
    `Expected ${EXPECTED_MIGRATIONS} manifest rows; found ${manifestRows.size}`,
  );
}

for (const name of names) {
  const contents = await readFile(join(MIGRATIONS_DIR, name));
  const expected = manifestRows.get(name);
  if (!expected) throw new Error(`Migration missing from manifest: ${name}`);
  const actualBytes = contents.byteLength;
  const actualSha256 = createHash("sha256").update(contents).digest("hex");
  if (actualBytes !== expected.bytes || actualSha256 !== expected.sha256) {
    throw new Error(
      `Source integrity mismatch for ${name}: ${actualBytes} bytes / ${actualSha256}`,
    );
  }
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10_000,
  ssl: false,
});
const client = await pool.connect();

try {
  const baseline = await client.query(`
    select
      current_database() as database_name,
      current_setting('server_version_num') as server_version_num,
      to_regclass('auth.users') is not null as auth_users_ready,
      to_regclass('storage.buckets') is not null as storage_ready,
      to_regclass('supabase_migrations.schema_migrations') is not null as migrations_ledger_ready,
      exists (select 1 from pg_roles where rolname = 'anon') as anon_role_ready,
      exists (select 1 from pg_roles where rolname = 'authenticated') as authenticated_role_ready,
      exists (select 1 from pg_roles where rolname = 'service_role') as service_role_ready,
      exists (select 1 from pg_extension where extname = 'vector') as vector_ready
  `);
  const state = baseline.rows[0];
  console.log("[migration-replay] connected", JSON.stringify(state));
  if (state.migrations_ledger_ready) {
    const localLedger = await client.query(
      "select count(*)::int as count from supabase_migrations.schema_migrations",
    );
    if (localLedger.rows[0].count !== 0) {
      throw new Error(
        "Supabase startup auto-applied project migrations before the controlled replay",
      );
    }
  }
  if (
    !state.auth_users_ready ||
    !state.storage_ready ||
    !state.anon_role_ready ||
    !state.authenticated_role_ready ||
    !state.service_role_ready
  ) {
    throw new Error("Local Supabase base schemas/roles are not ready");
  }

  for (const name of names) {
    const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
    await client.query("BEGIN");
    try {
      // Production contains this legacy trigger helper, but it is not part
      // of the 69-row migration ledger (it predates the recorded history).
      // Recreate that verified baseline object only in the disposable replay DB
      // before the historical migration alters its search_path.
      if (name === "20261006154551_harden_authz_server_only_surfaces_20261006.sql") {
        const baselineHelper = await client.query(`
          select
            to_regclass('public.loop_parental_controls') is not null as table_exists,
            to_regprocedure('public.loop_parental_controls_set_updated_at()') is not null as function_exists
        `);
        if (!baselineHelper.rows[0].table_exists) {
          // Rebuild the verified pre-ledger Production table baseline in this
          // disposable local database only. Never copy the single live row.
          await client.query(`
            create table public.loop_parental_controls (
              user_id uuid primary key references auth.users(id) on delete cascade,
              pin_hash text not null,
              pin_salt text not null,
              failed_attempts integer not null default 0
                constraint loop_parental_controls_failed_attempts_check
                check (failed_attempts >= 0 and failed_attempts <= 5),
              locked_until timestamptz,
              created_at timestamptz not null default now(),
              updated_at timestamptz not null default now()
            );
            create index loop_parental_controls_locked_until_idx
              on public.loop_parental_controls (locked_until);
            alter table public.loop_parental_controls enable row level security;
            revoke all on table public.loop_parental_controls from public, anon, authenticated;
            grant all on table public.loop_parental_controls to postgres, service_role;
          `);
        }
        if (!baselineHelper.rows[0].function_exists) {
          await client.query(`
            create function public.loop_parental_controls_set_updated_at()
            returns trigger
            language plpgsql
            set search_path to 'public', 'pg_temp'
            as $function$
            begin
              new.updated_at = now();
              return new;
            end;
            $function$;
          `);
        }
        await client.query(`
          do $replay$
          begin
            if not exists (
              select 1
              from pg_trigger
              where tgrelid = 'public.loop_parental_controls'::regclass
                and tgname = 'loop_parental_controls_set_updated_at'
                and not tgisinternal
            ) then
              execute 'create trigger loop_parental_controls_set_updated_at before update on public.loop_parental_controls for each row execute function public.loop_parental_controls_set_updated_at()';
            end if;
          end
          $replay$;
        `);
        console.log("[migration-replay] restored verified pre-ledger parental-controls trigger helper in local replay DB");
      }

      // Three server-only tables exist in the Production baseline but are
      // intentionally absent from the 69-row Supabase migration ledger.
      // Recreate their verified, empty schemas only in this disposable local
      // replay DB. The historical deep-clean migration below adds the deny
      // policies, so this fixture enables RLS but does not create policies.
      if (name === "20261006231321_deep_clean_server_only_rls_20261007.sql") {
        const baselineTables = await client.query(`
          select
            to_regclass('public.bridge_creator_notifications') is not null as creator_notifications,
            to_regclass('public.loop_media_migration_queue') is not null as media_migration_queue
        `);

        if (!baselineTables.rows[0].creator_notifications) {
          await client.query(`
            create table public.bridge_creator_notifications (
              id bigserial primary key,
              legacy_user_id integer not null,
              email text not null,
              notification_type text not null,
              title_ids text[] not null,
              status text not null default 'PENDING'
                constraint bridge_creator_notifications_status_check
                check (status in ('PENDING', 'SENT', 'FAILED')),
              provider text not null default 'hostinger_mail',
              provider_message text,
              sent_at timestamptz,
              created_at timestamptz not null default now()
            );
            alter table public.bridge_creator_notifications enable row level security;
          `);
        }

        if (!baselineTables.rows[0].media_migration_queue) {
          await client.query(`
            create table public.loop_media_migration_queue (
              id bigserial primary key,
              legacy_film_id integer not null,
              title_id text not null,
              owner_email text not null,
              asset_kind text not null
                constraint loop_media_migration_queue_asset_kind_check
                check (asset_kind in ('MASTER', 'TRAILER', 'POSTER')),
              source_provider text not null default 'aws_legacy',
              source_key text,
              target_provider text not null default 'supabase_storage',
              target_bucket text not null,
              target_path text,
              status text not null default 'PENDING_REUPLOAD'
                constraint loop_media_migration_queue_status_check
                check (status in ('PENDING_REUPLOAD', 'UPLOADED', 'VERIFIED', 'MISSING_SOURCE_MEDIA', 'FAILED')),
              notes text,
              created_at timestamptz not null default now(),
              updated_at timestamptz not null default now(),
              constraint loop_media_migration_queue_legacy_film_id_asset_kind_key
                unique (legacy_film_id, asset_kind)
            );
            alter table public.loop_media_migration_queue enable row level security;
          `);
        }
        console.log("[migration-replay] restored two verified empty pre-ledger server-only table baselines locally");
      }

      // The Story/Concept module predates the 69-row migration ledger.
      // Production has three rows in bridge_story_concept_submissions; recreate
      // only the schema/policies/grants locally and never copy those records.
      if (name === "20261113090257_bridge_story_concept_nonrow_privileges_20261113.sql") {
        await client.query(`
          alter table public.bridge_titles
            add column if not exists submission_type text
            check (submission_type in ('finished_film', 'story_concept'))
            default 'finished_film';

          create table if not exists public.bridge_story_concept_submissions (
            id uuid primary key default gen_random_uuid(),
            title_id text not null unique
              references public.bridge_titles(id) on delete cascade,
            logline text,
            synopsis text,
            treatment_url text,
            screenplay_url text,
            genre text[] default '{}',
            estimated_budget_range text,
            target_platforms text[] default '{}',
            curation_status text not null default 'PENDING'
              check (curation_status in (
                'PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'INTRODUCED_TO_BUYERS'
              )),
            admin_notes text,
            introduced_to_buyers_at timestamptz,
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now()
          );
          create index if not exists bridge_story_concept_curation_idx
            on public.bridge_story_concept_submissions (curation_status, created_at desc);
          alter table public.bridge_story_concept_submissions enable row level security;
          revoke all on table public.bridge_story_concept_submissions from public, anon, authenticated;
          grant select, insert, update, delete, maintain
            on table public.bridge_story_concept_submissions to anon, authenticated;
          grant all on table public.bridge_story_concept_submissions to postgres, service_role;

          create table if not exists public.bridge_buyer_interest (
            id uuid primary key default gen_random_uuid(),
            concept_submission_id uuid not null
              references public.bridge_story_concept_submissions(id) on delete cascade,
            buyer_user_id text not null,
            interest_level text not null default 'VIEWED'
              check (interest_level in ('VIEWED', 'INTERESTED', 'REQUESTED_MATERIALS', 'PASSED')),
            notes text,
            created_at timestamptz not null default now()
          );
          create index if not exists bridge_buyer_interest_concept_idx
            on public.bridge_buyer_interest (concept_submission_id, created_at desc);
          alter table public.bridge_buyer_interest enable row level security;
          revoke all on table public.bridge_buyer_interest from public, anon, authenticated;
          grant all on table public.bridge_buyer_interest to postgres, service_role;
        `);

        await client.query(`
          do $replay$
          begin
            if not exists (
              select 1 from pg_policy
              where polrelid = 'public.bridge_story_concept_submissions'::regclass
                and polname = 'Deny anonymous public access'
            ) then
              create policy "Deny anonymous public access"
                on public.bridge_story_concept_submissions
                for all to anon using (false);
            end if;
            if not exists (
              select 1 from pg_policy
              where polrelid = 'public.bridge_story_concept_submissions'::regclass
                and polname = 'bridge_story_concept_submissions_owner_only'
            ) then
              create policy bridge_story_concept_submissions_owner_only
                on public.bridge_story_concept_submissions
                for all to authenticated
                using (exists (
                  select 1
                  from public.bridge_titles t
                  join public.bridge_loop_identity_links l
                    on l.bridge_user_id = t.owner_user_id
                  where t.id = bridge_story_concept_submissions.title_id
                    and l.auth_user_id = (select auth.uid())
                ))
                with check (exists (
                  select 1
                  from public.bridge_titles t
                  join public.bridge_loop_identity_links l
                    on l.bridge_user_id = t.owner_user_id
                  where t.id = bridge_story_concept_submissions.title_id
                    and l.auth_user_id = (select auth.uid())
                ));
            end if;
          end
          $replay$;
        `);
        console.log("[migration-replay] restored Story/Concept pre-ledger schema and RLS baseline locally; no Production rows copied");
      }

      // The Delivery Desk table predates the 69-row migration ledger.
      // Recreate its empty schema and existing internal-only RLS policy locally;
      // the Production table currently has zero rows, and no live data is copied.
      if (name === "20261114135437_bridge_delivery_job_ownership_20261114.sql") {
        await client.query(`
          create table public.bridge_delivery_jobs (
            id uuid primary key default gen_random_uuid(),
            title_id text not null
              references public.bridge_titles(id) on delete cascade,
            job_type text not null
              constraint bridge_delivery_jobs_job_type_check
              check (job_type in ('dubbing', 'loudness', 'imf', 'dcp', 'human_qc', 'localization')),
            status text not null default 'requested'
              constraint bridge_delivery_jobs_status_check
              check (status in ('requested', 'in_progress', 'completed', 'failed', 'approved')),
            assigned_vendor text,
            delivery_receipt_url text,
            admin_sign_off boolean not null default false,
            created_at timestamptz not null default now(),
            updated_at timestamptz not null default now()
          );
          create index bridge_delivery_jobs_status_idx
            on public.bridge_delivery_jobs (status);
          create index bridge_delivery_jobs_title_id_idx
            on public.bridge_delivery_jobs (title_id);
          alter table public.bridge_delivery_jobs enable row level security;
          revoke all on table public.bridge_delivery_jobs from public;
          grant all on table public.bridge_delivery_jobs to anon, authenticated, postgres, service_role;
          create policy bridge_delivery_jobs_internal_only
            on public.bridge_delivery_jobs
            for all to authenticated
            using ((select private.bridge_is_internal()))
            with check ((select private.bridge_is_internal()));
        `);
        console.log("[migration-replay] restored empty Delivery Desk pre-ledger schema and internal-only RLS baseline locally; no Production rows copied");
      }

      if (name === FIXTURE_MIGRATION) {
        const current = await client.query(`
          select count(*)::int as count
          from public.bridge_profiles
          where account_type = 'studio'
            and upper(trim(organization_name)) = 'STREAMVISTA OPC PVT LTD'
        `);
        if (current.rows[0].count !== 0) {
          throw new Error(
            "Unexpected StreamVista Studio profile exists before test fixture",
          );
        }
        await client.query(
          `insert into public.bridge_profiles
            (user_id, email, display_name, account_type, organization_name,
             email_verified, internal_role, organization_id)
           values ($1, $2, $3, 'studio', 'STREAMVISTA OPC PVT LTD', true, null, null)`,
          [
            FIXTURE_USER_ID,
            FIXTURE_EMAIL,
            "Migration Replay Fixture",
          ],
        );
      }

      await client.query(sql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Migration failed: ${name}: ${error?.message || error}`);
    }
    console.log(`[migration-replay] applied ${name}`);
  }

  // Creator Document Vault and title-document links are verified pre-ledger
  // Production baselines. Recreate only empty schemas in this disposable replay DB.
  await client.query(`
    create table if not exists public.bridge_creator_documents (
      id text primary key,
      owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
      owner_account_type text not null check (owner_account_type in ('independent_creator','studio')),
      owner_organization_id text,
      document_type text not null check (document_type in (
        'FINISHED_FILM_AGREEMENT','STORY_CONCEPT_AGREEMENT','DISTRIBUTION_AGREEMENT',
        'OWNERSHIP_CHAIN_OF_TITLE','AUTHOR_ASSIGNMENT','MUSIC_RIGHTS','OTHER'
      )),
      file_name text not null,
      content_type text not null,
      byte_size bigint,
      storage_key text not null unique,
      status text not null default 'PENDING_UPLOAD' check (status in ('PENDING_UPLOAD','VERIFIED','REVOKED')),
      created_by text not null references public.bridge_profiles(user_id) on delete restrict,
      verified_at timestamptz,
      revoked_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint bridge_creator_documents_check check (
        (owner_account_type='independent_creator' and owner_organization_id is null)
        or owner_account_type='studio'
      )
    );
    create index if not exists bridge_creator_documents_owner_idx
      on public.bridge_creator_documents(owner_user_id,created_at desc);
    create index if not exists bridge_creator_documents_org_idx
      on public.bridge_creator_documents(owner_organization_id,created_at desc)
      where owner_organization_id is not null;

    create table if not exists public.bridge_title_document_links (
      id text primary key,
      title_id text not null references public.bridge_titles(id) on delete cascade,
      document_id text not null references public.bridge_creator_documents(id) on delete restrict,
      evidence_type text not null check (evidence_type in (
        'FINISHED_FILM_AGREEMENT','STORY_CONCEPT_AGREEMENT','DISTRIBUTION_AGREEMENT',
        'OWNERSHIP_CHAIN_OF_TITLE','AUTHOR_ASSIGNMENT','MUSIC_RIGHTS','OTHER'
      )),
      linked_by text not null references public.bridge_profiles(user_id) on delete restrict,
      created_at timestamptz not null default now(),
      unique(title_id,document_id,evidence_type)
    );
    create index if not exists bridge_title_document_links_title_idx
      on public.bridge_title_document_links(title_id,created_at desc);

    alter table public.bridge_creator_documents enable row level security;
    alter table public.bridge_title_document_links enable row level security;
    revoke all on table public.bridge_creator_documents,public.bridge_title_document_links from public,anon,authenticated;
    grant all on table public.bridge_creator_documents,public.bridge_title_document_links to postgres,service_role;
  `);
  await client.query(`
    do $document_deny$
    begin
      if not exists (select 1 from pg_policy where polrelid='public.bridge_creator_documents'::regclass and polname='deny_browser_access') then
        create policy deny_browser_access on public.bridge_creator_documents for all to anon,authenticated using(false) with check(false);
      end if;
      if not exists (select 1 from pg_policy where polrelid='public.bridge_title_document_links'::regclass and polname='deny_browser_access') then
        create policy deny_browser_access on public.bridge_title_document_links for all to anon,authenticated using(false) with check(false);
      end if;
    end
    $document_deny$;
  `);
  console.log("[migration-replay] restored empty pre-ledger Creator Document Vault schema locally; no Production document rows copied");

  // DIT trigger guards are part of the verified hosted Testing baseline but
  // predate the recovered Production migration ledger. Restore only their
  // function definitions in this disposable local replay DB so the
  // Testing-only search_path hardening candidate can be replayed faithfully.
  await client.query(`
    create or replace function public.bridge_dit_reject_manifest_mutation()
    returns trigger
    language plpgsql
    set search_path = ''
    as $function$
    begin
      raise exception 'DIT source manifest evidence is immutable';
    end;
    $function$;

    create or replace function public.bridge_dit_reject_session_manifest_mutation()
    returns trigger
    language plpgsql
    set search_path = ''
    as $function$
    begin
      if new.source_manifest_sha256 is distinct from old.source_manifest_sha256
        or new.source_file_count is distinct from old.source_file_count
        or new.source_total_bytes is distinct from old.source_total_bytes
        or new.source_root is distinct from old.source_root
        or new.source_volume is distinct from old.source_volume
      then
        raise exception 'DIT source manifest identity is immutable';
      end if;
      return new;
    end;
    $function$;
  `);
  console.log("[migration-replay] restored verified pre-ledger DIT trigger functions locally");

  // The Legal Evidence Vault is a verified empty pre-ledger Testing baseline.
  // Recreate only its schema/security boundary in this disposable replay database;
  // the hosted Testing tables contain zero rows and no user evidence is copied.
  await client.query(`
    create table if not exists public.bridge_legal_evidence_documents (
      id uuid primary key default gen_random_uuid(),
      title_id text not null references public.bridge_titles(id) on update restrict on delete restrict,
      submitted_by text not null references public.bridge_profiles(user_id) on delete restrict,
      document_type text not null check (document_type in ('OWNERSHIP_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER','DISTRIBUTION_AGREEMENT','OTHER')),
      file_name text not null check (length(btrim(file_name)) between 1 and 160),
      object_key text not null unique check (length(btrim(object_key)) > 0),
      content_type text not null check (content_type in ('application/pdf','image/jpeg','image/png')),
      expected_byte_size bigint not null check (expected_byte_size between 1 and 26214400),
      byte_size bigint,
      etag text,
      status text not null default 'PENDING_UPLOAD' check (status in ('PENDING_UPLOAD','UPLOAD_VERIFIED','UPLOAD_REJECTED')),
      confirmed_by text references public.bridge_profiles(user_id) on delete restrict,
      verified_at timestamptz,
      created_at timestamptz not null default now(),
      rights_grant_id uuid references public.bridge_rights_grants(id),
      checksum_sha256 char(64) check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-fA-F]{64}
    const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Candidate migration failed: ${name}: ${error?.message || error}`);
    }
    console.log(`[migration-replay] applied candidate-only migration ${name}`);
  }

  // Production's current Bridge Data API security baseline is not fully
  // represented by the 69-row migration ledger. Recreate it locally after
  // replay from read-only Production catalog evidence only.
  await client.query(`
    do $bridge_rls_baseline$
    declare table_record record;
    begin
      for table_record in
        select c.relname
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind = 'r'
          and substring(c.relname from 1 for 7) = 'bridge_'
      loop
        execute format(
          'alter table public.%I enable row level security',
          table_record.relname
        );
      end loop;
    end
    $bridge_rls_baseline$;

    grant select on table
      public.bridge_profiles,
      public.bridge_titles,
      public.bridge_loop_identity_links,
      public.bridge_buyer_title_access
    to authenticated;

    do $bridge_core_policies$
    begin
      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_profiles'::regclass
          and polname = 'bridge_profiles_self_select'
      ) then
        create policy bridge_profiles_self_select
          on public.bridge_profiles
          for select to authenticated
          using (exists (
            select 1 from public.bridge_loop_identity_links l
            where l.auth_user_id = (select auth.uid())
              and l.bridge_user_id = bridge_profiles.user_id
          ));
      end if;

      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_titles'::regclass
          and polname = 'bridge_titles_owner_or_buyer_select'
      ) then
        create policy bridge_titles_owner_or_buyer_select
          on public.bridge_titles
          for select to authenticated
          using (exists (
            select 1
            from public.bridge_loop_identity_links l
            where l.auth_user_id = (select auth.uid())
              and (
                l.bridge_user_id = bridge_titles.owner_user_id
                or exists (
                  select 1
                  from public.bridge_buyer_title_access a
                  where a.title_id = bridge_titles.id
                    and a.buyer_user_id = l.bridge_user_id
                    and a.revoked_at is null
                    and (a.expires_at is null or a.expires_at > now())
                )
              )
          ));
      end if;

      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_loop_identity_links'::regclass
          and polname = 'bridge_identity_links_self_select'
      ) then
        create policy bridge_identity_links_self_select
          on public.bridge_loop_identity_links
          for select to authenticated
          using (auth_user_id = (select auth.uid()));
      end if;

      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_buyer_title_access'::regclass
          and polname = 'bridge_buyer_title_access_self_select'
      ) then
        create policy bridge_buyer_title_access_self_select
          on public.bridge_buyer_title_access
          for select to authenticated
          using (exists (
            select 1
            from public.bridge_loop_identity_links l
            where l.auth_user_id = (select auth.uid())
              and l.bridge_user_id = bridge_buyer_title_access.buyer_user_id
          ));
      end if;
    end
    $bridge_core_policies$;
  `);

  const bridgeRls = await client.query(`
    select
      count(*)::int as total_bridge_tables,
      count(*) filter (where not c.relrowsecurity)::int as rls_disabled_tables
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and substring(c.relname from 1 for 7) = 'bridge_'
  `);
  const corePolicies = await client.query(`
    select
      c.relname,
      c.relrowsecurity as rls_enabled,
      p.polname,
      p.polcmd,
      p.polroles = ARRAY[(select oid from pg_roles where rolname = 'authenticated')] as exact_authenticated_role,
      position('auth.uid()' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0 as binds_to_auth_user,
      case c.relname
        when 'bridge_profiles' then
          position('bridge_loop_identity_links' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
          and position('bridge_profiles.user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        when 'bridge_titles' then
          position('bridge_loop_identity_links' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
          and position('bridge_buyer_title_access' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
          and position('bridge_titles.owner_user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        when 'bridge_loop_identity_links' then
          position('auth_user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        when 'bridge_buyer_title_access' then
          position('bridge_buyer_title_access.buyer_user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        else false
      end as owner_scope_valid,
      has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
      has_table_privilege('anon', c.oid, 'SELECT') as anon_select
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_policy p
      on p.polrelid = c.oid
     and p.polname = case c.relname
       when 'bridge_profiles' then 'bridge_profiles_self_select'
       when 'bridge_titles' then 'bridge_titles_owner_or_buyer_select'
       when 'bridge_loop_identity_links' then 'bridge_identity_links_self_select'
       when 'bridge_buyer_title_access' then 'bridge_buyer_title_access_self_select'
     end
    where n.nspname = 'public'
      and c.relname in (
        'bridge_profiles','bridge_titles',
        'bridge_loop_identity_links','bridge_buyer_title_access'
      )
    order by c.relname
  `);
  if (
    bridgeRls.rows[0]?.total_bridge_tables < 1 ||
    bridgeRls.rows[0]?.rls_disabled_tables !== 0 ||
    corePolicies.rows.length !== 4 ||
    corePolicies.rows.some((row) =>
      !row.rls_enabled ||
      !row.polname ||
      row.polcmd !== 'r' ||
      !row.exact_authenticated_role ||
      !row.binds_to_auth_user ||
      !row.owner_scope_valid ||
      !row.authenticated_select ||
      row.anon_select
    )
  ) {
    throw new Error(
      "Core Bridge RLS/identity policy verification failed: " +
      JSON.stringify({ bridgeRls: bridgeRls.rows, corePolicies: corePolicies.rows }),
    );
  }
  console.log(
    `[migration-replay] verified RLS on all ${bridgeRls.rows[0].total_bridge_tables} Bridge tables and exact self/owner policies on four client-readable core tables`,
  );

  const expectedTables = [
    "public.bridge_titles",
    "public.bridge_assets",
    "public.bridge_payments",
    "public.bridge_webhook_events",
    "public.bridge_entitlements",
    "public.bridge_dit_ingest_sessions",
    "public.bridge_dit_storage_objects",
    "public.bridge_dit_copy_verifications",
    "private.bridge_inbound_mail_events",
    "public.bridge_production_assets",
    "public.bridge_delivery_jobs",
    "public.bridge_creator_documents",
    "public.bridge_title_document_links",
    "public.bridge_legal_acceptances",
    "public.bridge_service_requests",
    "public.bridge_service_request_events",
    "public.bridge_service_request_notifications",
    "public.bridge_story_concept_review_events",
    "public.bridge_story_concept_notifications",
    "public.bridge_title_owner_interests",
    "public.bridge_investment_agreements",
    "public.bridge_licensing_receipts",
    "public.bridge_licensing_allocations",
    "public.bridge_finance_reconciliations",
    "public.bridge_finance_reconciliation_items",
  ];
  const tableCheck = await client.query(
    "select name, to_regclass(name) is not null as exists from unnest($1::text[]) as t(name)",
    [expectedTables],
  );
  const missingTables = tableCheck.rows.filter((row) => !row.exists);
  if (missingTables.length) {
    throw new Error(
      "Missing expected tables after replay: " +
        missingTables.map((row) => row.name).join(", "),
    );
  }

  const financeRls = await client.query(`
    select c.relname,c.relrowsecurity as rls_enabled,
      exists(select 1 from pg_policy p where p.polrelid=c.oid
        and p.polname=c.relname || '_deny_client' and p.polcmd='*'
        and coalesce(pg_get_expr(p.polqual,p.polrelid),'')='false'
        and coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'')='false') as deny_policy_valid,
      has_table_privilege('anon',c.oid,'SELECT') as anon_select,
      has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_select,
      has_table_privilege('service_role',c.oid,'SELECT') as service_select,
      has_table_privilege('service_role',c.oid,'INSERT') as service_insert,
      has_table_privilege('service_role',c.oid,'UPDATE') as service_update
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[])
    order by c.relname
  `, [[
    "bridge_title_owner_interests","bridge_investment_agreements",
    "bridge_licensing_receipts","bridge_licensing_allocations",
    "bridge_finance_reconciliations","bridge_finance_reconciliation_items"
  ]]);
  if (financeRls.rows.length !== 6 || financeRls.rows.some((row) =>
    !row.rls_enabled || !row.deny_policy_valid || row.anon_select ||
    row.authenticated_select || !row.service_select || !row.service_insert || !row.service_update
  )) {
    throw new Error("Title finance server-only RLS/grants verification failed: " + JSON.stringify(financeRls.rows));
  }
  console.log("[migration-replay] PASS: all six title-finance tables enforce deny-client RLS and server-role grants");

  const baselineRls = await client.query(`
    select
      c.relname,
      c.relrowsecurity as rls_enabled,
      case
        when c.relname in (
          'bridge_creator_notifications',
          'loop_media_migration_queue',
          'loop_parental_controls'
        ) then exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid and p.polname = 'deny_client_access'
        )
        when c.relname = 'bridge_story_concept_submissions' then (
          exists (
            select 1 from pg_policy p
            where p.polrelid = c.oid and p.polname = 'Deny anonymous public access'
          )
          and exists (
            select 1 from pg_policy p
            where p.polrelid = c.oid
              and p.polname = 'bridge_story_concept_submissions_owner_only'
          )
        )
        when c.relname = 'bridge_buyer_interest' then not exists (
          select 1 from pg_policy p where p.polrelid = c.oid
        )
        when c.relname = 'bridge_delivery_jobs' then exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid
            and p.polname = 'bridge_delivery_jobs_internal_only'
            and p.polcmd = '*'
            and p.polroles = ARRAY[(select oid from pg_roles where rolname = 'authenticated')]
            and position(
              'private.bridge_is_internal' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')
            ) > 0
            and position(
              'private.bridge_is_internal' in coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
            ) > 0
        )
        when c.relname in (
          'bridge_creator_documents','bridge_title_document_links','bridge_legal_acceptances',
          'bridge_service_requests','bridge_service_request_events','bridge_service_request_notifications',
          'bridge_story_concept_review_events','bridge_story_concept_notifications'
        ) then exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid
            and p.polname = 'deny_browser_access'
            and p.polcmd = '*'
            and p.polroles @> ARRAY[(select oid from pg_roles where rolname='anon'),(select oid from pg_roles where rolname='authenticated')]
            and cardinality(p.polroles) = 2
            and coalesce(pg_get_expr(p.polqual,p.polrelid),'') = 'false'
            and coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'') = 'false'
        )
        else false
      end as policy_state_valid
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any($1::text[])
    order by c.relname
  `, [[
    "bridge_creator_notifications",
    "bridge_story_concept_submissions",
    "bridge_buyer_interest",
    "loop_media_migration_queue",
    "loop_parental_controls",
    "bridge_delivery_jobs",
    "bridge_creator_documents",
    "bridge_title_document_links",
    "bridge_legal_acceptances",
    "bridge_service_requests",
    "bridge_service_request_events",
    "bridge_service_request_notifications",
    "bridge_story_concept_review_events",
    "bridge_story_concept_notifications",
  ]]);
  if (
    baselineRls.rows.length !== 14 ||
    baselineRls.rows.some((row) => !row.rls_enabled || !row.policy_state_valid)
  ) {
    throw new Error(
      "Pre-ledger baseline RLS/policy verification failed: " +
        JSON.stringify(baselineRls.rows),
    );
  }

  const serviceFunctions = await client.query(`
    select proname,prosecdef,coalesce(array_to_string(proconfig,','),'') as config
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname = any($1::text[])
  `, [[
    "bridge_sync_service_request_order_state",
    "bridge_reject_service_request_event_mutation",
    "bridge_validate_service_request_status",
  ]]);
  if (serviceFunctions.rows.length !== 3 || serviceFunctions.rows.some((row) =>
    row.prosecdef || !row.config.includes("search_path=pg_catalog, public")
  )) {
    throw new Error("Service-request trigger functions must be invoker-only with hardened search_path: " + JSON.stringify(serviceFunctions.rows));
  }
  const serviceTriggers = await client.query(`
    select count(distinct trigger_name)::int as count
    from information_schema.triggers
    where trigger_schema='public'
      and trigger_name in (
        'bridge_service_request_order_state_sync',
        'bridge_service_request_events_immutable',
        'bridge_service_request_status_guard'
      )
  `);
  if (serviceTriggers.rows[0]?.count !== 3) {
    throw new Error("Service-request lifecycle/immutability triggers are incomplete");
  }
  const carouselReady = await client.query(`
    select
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='bridge_site_content' and column_name='carousel_slides') as column_ready,
      exists(select 1 from pg_constraint where conrelid='public.bridge_site_content'::regclass and conname='bridge_site_content_carousel_slides_array_check') as constraint_ready
  `);
  if (!carouselReady.rows[0]?.column_ready || !carouselReady.rows[0]?.constraint_ready) {
    throw new Error("Homepage carousel column/array constraint is incomplete");
  }

  const fixtureCheck = await client.query(
    `select
       (select count(*)::int from public.bridge_profiles
        where user_id = $1 and email = $2 and email_verified = true
          and organization_id is not null) as mapped_profiles,
       (select count(*)::int from public.bridge_organization_memberships
        where user_id = $1 and membership_role = 'owner' and status = 'active') as owner_memberships`,
    [FIXTURE_USER_ID, FIXTURE_EMAIL],
  );
  if (
    fixtureCheck.rows[0].mapped_profiles !== 1 ||
    fixtureCheck.rows[0].owner_memberships !== 1
  ) {
    throw new Error("The one-time Studio owner mapping did not complete in replay");
  }

  console.log(
    `[migration-replay] PASS: all ${names.length} Production-ledger migrations replayed in a fresh local Supabase stack.`,
  );
} finally {
  client.release();
  await pool.end();
}
),
      constraint bridge_legal_evidence_documents_verified_shape check (
        (status='UPLOAD_VERIFIED' and byte_size=expected_byte_size and etag is not null and verified_at is not null)
        or (status<>'UPLOAD_VERIFIED' and verified_at is null)
      )
    );
    create index if not exists bridge_legal_evidence_documents_grant_idx
      on public.bridge_legal_evidence_documents(title_id,rights_grant_id,document_type,status);
    create index if not exists bridge_legal_evidence_documents_title_created_idx
      on public.bridge_legal_evidence_documents(title_id,created_at desc);

    create table if not exists public.bridge_legal_evidence_events (
      id uuid primary key default gen_random_uuid(),
      document_id uuid not null references public.bridge_legal_evidence_documents(id) on delete restrict,
      title_id text not null references public.bridge_titles(id) on delete restrict,
      actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
      action text not null check (action in ('UPLOAD_REQUESTED','UPLOAD_VERIFIED','UPLOAD_REJECTED','SIGNED_DOWNLOAD_ISSUED')),
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    create index if not exists bridge_legal_evidence_events_document_created_idx
      on public.bridge_legal_evidence_events(document_id,created_at);

    alter table public.bridge_legal_evidence_documents enable row level security;
    alter table public.bridge_legal_evidence_events enable row level security;
    revoke all on public.bridge_legal_evidence_documents,public.bridge_legal_evidence_events
      from public,anon,authenticated;
    grant all on public.bridge_legal_evidence_documents,public.bridge_legal_evidence_events
      to postgres,service_role;
    do $legal_evidence_deny$
    begin
      if not exists (
        select 1 from pg_policy where polrelid='public.bridge_legal_evidence_documents'::regclass
          and polname='deny_anon_authenticated_bridge_legal_evidence_documents'
      ) then
        create policy deny_anon_authenticated_bridge_legal_evidence_documents
          on public.bridge_legal_evidence_documents for all to anon,authenticated
          using(false) with check(false);
      end if;
      if not exists (
        select 1 from pg_policy where polrelid='public.bridge_legal_evidence_events'::regclass
          and polname='deny_anon_authenticated_bridge_legal_evidence_events'
      ) then
        create policy deny_anon_authenticated_bridge_legal_evidence_events
          on public.bridge_legal_evidence_events for all to anon,authenticated
          using(false) with check(false);
      end if;
    end
    $legal_evidence_deny$;
  `);
  console.log("[migration-replay] restored verified empty Legal Evidence Vault schema and deny-client RLS locally; no Testing or Production evidence rows copied");

  // Apply candidate-only migrations after the recovered Production ledger.
  // This is an isolated local replay database, never a hosted STAGING/PRODUCTION DB.
  for (const name of candidateNames) {
    const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Candidate migration failed: ${name}: ${error?.message || error}`);
    }
    console.log(`[migration-replay] applied candidate-only migration ${name}`);
  }

  // Production's current Bridge Data API security baseline is not fully
  // represented by the 69-row migration ledger. Recreate it locally after
  // replay from read-only Production catalog evidence only.
  await client.query(`
    do $bridge_rls_baseline$
    declare table_record record;
    begin
      for table_record in
        select c.relname
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind = 'r'
          and substring(c.relname from 1 for 7) = 'bridge_'
      loop
        execute format(
          'alter table public.%I enable row level security',
          table_record.relname
        );
      end loop;
    end
    $bridge_rls_baseline$;

    grant select on table
      public.bridge_profiles,
      public.bridge_titles,
      public.bridge_loop_identity_links,
      public.bridge_buyer_title_access
    to authenticated;

    do $bridge_core_policies$
    begin
      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_profiles'::regclass
          and polname = 'bridge_profiles_self_select'
      ) then
        create policy bridge_profiles_self_select
          on public.bridge_profiles
          for select to authenticated
          using (exists (
            select 1 from public.bridge_loop_identity_links l
            where l.auth_user_id = (select auth.uid())
              and l.bridge_user_id = bridge_profiles.user_id
          ));
      end if;

      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_titles'::regclass
          and polname = 'bridge_titles_owner_or_buyer_select'
      ) then
        create policy bridge_titles_owner_or_buyer_select
          on public.bridge_titles
          for select to authenticated
          using (exists (
            select 1
            from public.bridge_loop_identity_links l
            where l.auth_user_id = (select auth.uid())
              and (
                l.bridge_user_id = bridge_titles.owner_user_id
                or exists (
                  select 1
                  from public.bridge_buyer_title_access a
                  where a.title_id = bridge_titles.id
                    and a.buyer_user_id = l.bridge_user_id
                    and a.revoked_at is null
                    and (a.expires_at is null or a.expires_at > now())
                )
              )
          ));
      end if;

      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_loop_identity_links'::regclass
          and polname = 'bridge_identity_links_self_select'
      ) then
        create policy bridge_identity_links_self_select
          on public.bridge_loop_identity_links
          for select to authenticated
          using (auth_user_id = (select auth.uid()));
      end if;

      if not exists (
        select 1 from pg_policy
        where polrelid = 'public.bridge_buyer_title_access'::regclass
          and polname = 'bridge_buyer_title_access_self_select'
      ) then
        create policy bridge_buyer_title_access_self_select
          on public.bridge_buyer_title_access
          for select to authenticated
          using (exists (
            select 1
            from public.bridge_loop_identity_links l
            where l.auth_user_id = (select auth.uid())
              and l.bridge_user_id = bridge_buyer_title_access.buyer_user_id
          ));
      end if;
    end
    $bridge_core_policies$;
  `);

  const bridgeRls = await client.query(`
    select
      count(*)::int as total_bridge_tables,
      count(*) filter (where not c.relrowsecurity)::int as rls_disabled_tables
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and substring(c.relname from 1 for 7) = 'bridge_'
  `);
  const corePolicies = await client.query(`
    select
      c.relname,
      c.relrowsecurity as rls_enabled,
      p.polname,
      p.polcmd,
      p.polroles = ARRAY[(select oid from pg_roles where rolname = 'authenticated')] as exact_authenticated_role,
      position('auth.uid()' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0 as binds_to_auth_user,
      case c.relname
        when 'bridge_profiles' then
          position('bridge_loop_identity_links' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
          and position('bridge_profiles.user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        when 'bridge_titles' then
          position('bridge_loop_identity_links' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
          and position('bridge_buyer_title_access' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
          and position('bridge_titles.owner_user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        when 'bridge_loop_identity_links' then
          position('auth_user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        when 'bridge_buyer_title_access' then
          position('bridge_buyer_title_access.buyer_user_id' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')) > 0
        else false
      end as owner_scope_valid,
      has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
      has_table_privilege('anon', c.oid, 'SELECT') as anon_select
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_policy p
      on p.polrelid = c.oid
     and p.polname = case c.relname
       when 'bridge_profiles' then 'bridge_profiles_self_select'
       when 'bridge_titles' then 'bridge_titles_owner_or_buyer_select'
       when 'bridge_loop_identity_links' then 'bridge_identity_links_self_select'
       when 'bridge_buyer_title_access' then 'bridge_buyer_title_access_self_select'
     end
    where n.nspname = 'public'
      and c.relname in (
        'bridge_profiles','bridge_titles',
        'bridge_loop_identity_links','bridge_buyer_title_access'
      )
    order by c.relname
  `);
  if (
    bridgeRls.rows[0]?.total_bridge_tables < 1 ||
    bridgeRls.rows[0]?.rls_disabled_tables !== 0 ||
    corePolicies.rows.length !== 4 ||
    corePolicies.rows.some((row) =>
      !row.rls_enabled ||
      !row.polname ||
      row.polcmd !== 'r' ||
      !row.exact_authenticated_role ||
      !row.binds_to_auth_user ||
      !row.owner_scope_valid ||
      !row.authenticated_select ||
      row.anon_select
    )
  ) {
    throw new Error(
      "Core Bridge RLS/identity policy verification failed: " +
      JSON.stringify({ bridgeRls: bridgeRls.rows, corePolicies: corePolicies.rows }),
    );
  }
  console.log(
    `[migration-replay] verified RLS on all ${bridgeRls.rows[0].total_bridge_tables} Bridge tables and exact self/owner policies on four client-readable core tables`,
  );

  const expectedTables = [
    "public.bridge_titles",
    "public.bridge_assets",
    "public.bridge_payments",
    "public.bridge_webhook_events",
    "public.bridge_entitlements",
    "public.bridge_dit_ingest_sessions",
    "public.bridge_dit_storage_objects",
    "public.bridge_dit_copy_verifications",
    "private.bridge_inbound_mail_events",
    "public.bridge_production_assets",
    "public.bridge_delivery_jobs",
    "public.bridge_creator_documents",
    "public.bridge_title_document_links",
    "public.bridge_legal_acceptances",
    "public.bridge_service_requests",
    "public.bridge_service_request_events",
    "public.bridge_service_request_notifications",
    "public.bridge_story_concept_review_events",
    "public.bridge_story_concept_notifications",
    "public.bridge_title_owner_interests",
    "public.bridge_investment_agreements",
    "public.bridge_licensing_receipts",
    "public.bridge_licensing_allocations",
    "public.bridge_finance_reconciliations",
    "public.bridge_finance_reconciliation_items",
  ];
  const tableCheck = await client.query(
    "select name, to_regclass(name) is not null as exists from unnest($1::text[]) as t(name)",
    [expectedTables],
  );
  const missingTables = tableCheck.rows.filter((row) => !row.exists);
  if (missingTables.length) {
    throw new Error(
      "Missing expected tables after replay: " +
        missingTables.map((row) => row.name).join(", "),
    );
  }

  const financeRls = await client.query(`
    select c.relname,c.relrowsecurity as rls_enabled,
      exists(select 1 from pg_policy p where p.polrelid=c.oid
        and p.polname=c.relname || '_deny_client' and p.polcmd='*'
        and coalesce(pg_get_expr(p.polqual,p.polrelid),'')='false'
        and coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'')='false') as deny_policy_valid,
      has_table_privilege('anon',c.oid,'SELECT') as anon_select,
      has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_select,
      has_table_privilege('service_role',c.oid,'SELECT') as service_select,
      has_table_privilege('service_role',c.oid,'INSERT') as service_insert,
      has_table_privilege('service_role',c.oid,'UPDATE') as service_update
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[])
    order by c.relname
  `, [[
    "bridge_title_owner_interests","bridge_investment_agreements",
    "bridge_licensing_receipts","bridge_licensing_allocations",
    "bridge_finance_reconciliations","bridge_finance_reconciliation_items"
  ]]);
  if (financeRls.rows.length !== 6 || financeRls.rows.some((row) =>
    !row.rls_enabled || !row.deny_policy_valid || row.anon_select ||
    row.authenticated_select || !row.service_select || !row.service_insert || !row.service_update
  )) {
    throw new Error("Title finance server-only RLS/grants verification failed: " + JSON.stringify(financeRls.rows));
  }
  console.log("[migration-replay] PASS: all six title-finance tables enforce deny-client RLS and server-role grants");

  const baselineRls = await client.query(`
    select
      c.relname,
      c.relrowsecurity as rls_enabled,
      case
        when c.relname in (
          'bridge_creator_notifications',
          'loop_media_migration_queue',
          'loop_parental_controls'
        ) then exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid and p.polname = 'deny_client_access'
        )
        when c.relname = 'bridge_story_concept_submissions' then (
          exists (
            select 1 from pg_policy p
            where p.polrelid = c.oid and p.polname = 'Deny anonymous public access'
          )
          and exists (
            select 1 from pg_policy p
            where p.polrelid = c.oid
              and p.polname = 'bridge_story_concept_submissions_owner_only'
          )
        )
        when c.relname = 'bridge_buyer_interest' then not exists (
          select 1 from pg_policy p where p.polrelid = c.oid
        )
        when c.relname = 'bridge_delivery_jobs' then exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid
            and p.polname = 'bridge_delivery_jobs_internal_only'
            and p.polcmd = '*'
            and p.polroles = ARRAY[(select oid from pg_roles where rolname = 'authenticated')]
            and position(
              'private.bridge_is_internal' in coalesce(pg_get_expr(p.polqual, p.polrelid), '')
            ) > 0
            and position(
              'private.bridge_is_internal' in coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
            ) > 0
        )
        when c.relname in (
          'bridge_creator_documents','bridge_title_document_links','bridge_legal_acceptances',
          'bridge_service_requests','bridge_service_request_events','bridge_service_request_notifications',
          'bridge_story_concept_review_events','bridge_story_concept_notifications'
        ) then exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid
            and p.polname = 'deny_browser_access'
            and p.polcmd = '*'
            and p.polroles @> ARRAY[(select oid from pg_roles where rolname='anon'),(select oid from pg_roles where rolname='authenticated')]
            and cardinality(p.polroles) = 2
            and coalesce(pg_get_expr(p.polqual,p.polrelid),'') = 'false'
            and coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'') = 'false'
        )
        else false
      end as policy_state_valid
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any($1::text[])
    order by c.relname
  `, [[
    "bridge_creator_notifications",
    "bridge_story_concept_submissions",
    "bridge_buyer_interest",
    "loop_media_migration_queue",
    "loop_parental_controls",
    "bridge_delivery_jobs",
    "bridge_creator_documents",
    "bridge_title_document_links",
    "bridge_legal_acceptances",
    "bridge_service_requests",
    "bridge_service_request_events",
    "bridge_service_request_notifications",
    "bridge_story_concept_review_events",
    "bridge_story_concept_notifications",
  ]]);
  if (
    baselineRls.rows.length !== 14 ||
    baselineRls.rows.some((row) => !row.rls_enabled || !row.policy_state_valid)
  ) {
    throw new Error(
      "Pre-ledger baseline RLS/policy verification failed: " +
        JSON.stringify(baselineRls.rows),
    );
  }

  const serviceFunctions = await client.query(`
    select proname,prosecdef,coalesce(array_to_string(proconfig,','),'') as config
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname = any($1::text[])
  `, [[
    "bridge_sync_service_request_order_state",
    "bridge_reject_service_request_event_mutation",
    "bridge_validate_service_request_status",
  ]]);
  if (serviceFunctions.rows.length !== 3 || serviceFunctions.rows.some((row) =>
    row.prosecdef || !row.config.includes("search_path=pg_catalog, public")
  )) {
    throw new Error("Service-request trigger functions must be invoker-only with hardened search_path: " + JSON.stringify(serviceFunctions.rows));
  }
  const serviceTriggers = await client.query(`
    select count(distinct trigger_name)::int as count
    from information_schema.triggers
    where trigger_schema='public'
      and trigger_name in (
        'bridge_service_request_order_state_sync',
        'bridge_service_request_events_immutable',
        'bridge_service_request_status_guard'
      )
  `);
  if (serviceTriggers.rows[0]?.count !== 3) {
    throw new Error("Service-request lifecycle/immutability triggers are incomplete");
  }
  const carouselReady = await client.query(`
    select
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='bridge_site_content' and column_name='carousel_slides') as column_ready,
      exists(select 1 from pg_constraint where conrelid='public.bridge_site_content'::regclass and conname='bridge_site_content_carousel_slides_array_check') as constraint_ready
  `);
  if (!carouselReady.rows[0]?.column_ready || !carouselReady.rows[0]?.constraint_ready) {
    throw new Error("Homepage carousel column/array constraint is incomplete");
  }

  const fixtureCheck = await client.query(
    `select
       (select count(*)::int from public.bridge_profiles
        where user_id = $1 and email = $2 and email_verified = true
          and organization_id is not null) as mapped_profiles,
       (select count(*)::int from public.bridge_organization_memberships
        where user_id = $1 and membership_role = 'owner' and status = 'active') as owner_memberships`,
    [FIXTURE_USER_ID, FIXTURE_EMAIL],
  );
  if (
    fixtureCheck.rows[0].mapped_profiles !== 1 ||
    fixtureCheck.rows[0].owner_memberships !== 1
  ) {
    throw new Error("The one-time Studio owner mapping did not complete in replay");
  }

  console.log(
    `[migration-replay] PASS: all ${names.length} Production-ledger migrations replayed in a fresh local Supabase stack.`,
  );
} finally {
  client.release();
  await pool.end();
}

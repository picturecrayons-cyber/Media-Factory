#!/usr/bin/env node
/**
 * Replay the Production-candidate legal-evidence migration chain against the
 * disposable local Supabase database after the verified Production baseline.
 * This script refuses all hosted database endpoints.
 */
import { readdir, readFile } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(root, "supabase/production-candidate-migrations");
const databaseUrl = process.env.SUPABASE_REPLAY_DATABASE_URL?.trim();
const expected = [
  "20261203090000_bridge_rights_evidence_baseline.sql",
  "20261203090100_bridge_legal_evidence_vault.sql",
  "20261203090200_bridge_rights_evidence_vault_binding.sql",
  "20261203090300_bridge_loop_publication_status_normalization.sql",
  "20261203090400_bridge_rights_evidence_privilege_hardening.sql",
  "20261203090500_bridge_legal_document_service_role_write_lockdown.sql",
  "20261203090600_bridge_draft_title_archival.sql",
];

if (!databaseUrl) throw new Error("SUPABASE_REPLAY_DATABASE_URL is required");
let url;
try { url = new URL(databaseUrl); } catch { throw new Error("Replay URL is invalid"); }
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  url.port !== "55432" ||
  url.pathname !== "/postgres" ||
  decodeURIComponent(url.username) !== "postgres" ||
  url.search || url.hash
) {
  throw new Error("Production-candidate replay is restricted to local Supabase Postgres at localhost:55432/postgres");
}

const files = (await readdir(dir)).filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/.test(name)).sort();
if (JSON.stringify(files) !== JSON.stringify(expected)) {
  throw new Error(`Unexpected Production-candidate migration set: ${files.join(", ")}`);
}

const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10000, ssl: false });
const client = await pool.connect();
try {
  const baseline = await client.query(`
    select
      to_regclass('public.bridge_titles') is not null as titles,
      to_regclass('public.bridge_profiles') is not null as profiles,
      to_regclass('public.bridge_rights_grants') is not null as grants,
      to_regclass('public.bridge_asset_versions') is not null as asset_versions,
      to_regclass('public.bridge_loop_publications') is not null as publications,
      to_regclass('supabase_migrations.schema_migrations') is not null as migration_ledger
  `);
  const state = baseline.rows[0];
  if (!state.titles || !state.profiles || !state.grants || !state.asset_versions || !state.publications || !state.migration_ledger) {
    throw new Error("Verified Production baseline is incomplete for legal-evidence candidate replay");
  }

  for (const name of files) {
    if (name === "20261203090300_bridge_loop_publication_status_normalization.sql") {
      const titleId = "candidate-status-migration-title";
      const loopTitleId = "7a4b5b67-8f8a-4bb5-98bd-79c8a8d1b003";
      await client.query(
        `insert into public.bridge_titles
          (id,slug,name,owner_user_id,owner_account_type,status,synopsis,language,licensing_fee_paise,content_type,
           genres,credits,keywords,external_ids,created_at,updated_at)
         values ($1,'candidate-status-migration-title','Migration Test','candidate-owner','independent_creator',
           'DRAFT','','Malayalam',0,'Film','[]'::jsonb,'[]'::jsonb,'[]'::jsonb,'{}'::jsonb,now(),now())`,
        [titleId],
      );
      await client.query(
        `insert into public.loop_titles (id,bridge_title_id,slug,title,content_type,metadata)
         values ($1,$2,'candidate-status-migration-title','Migration Test','Film','{}'::jsonb)`,
        [loopTitleId,titleId],
      );
      await client.query(
        `insert into public.bridge_loop_publications
          (bridge_title_id,loop_title_id,authorization_status,territories,languages,exploitation_models,metadata)
         values ($1,$2,'revoked',array['WORLDWIDE'],array['Malayalam'],array['SVOD'],'{}'::jsonb)`,
        [titleId,loopTitleId],
      );
      console.log("[production-candidate-replay] seeded one disposable lowercase revoked publication for conversion coverage");
    }
    const sql = await readFile(join(dir, name), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("commit");
      console.log(`[production-candidate-replay] applied ${name}`);
    } catch (error) {
      await client.query("rollback");
      throw new Error(`Candidate migration failed: ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const verification = await client.query(`
    select
      to_regclass('public.bridge_rights_evidence') is not null as rights_evidence,
      to_regclass('public.bridge_legal_evidence_documents') is not null as evidence_documents,
      to_regclass('public.bridge_legal_evidence_events') is not null as evidence_events,
      to_regclass('public.bridge_legal_review_events') is not null as legal_review_events,
      exists (
        select 1 from information_schema.columns
        where table_schema='public' and table_name='bridge_legal_evidence_documents'
          and column_name='rights_grant_id'
      ) as documents_grant_bound,
      exists (
        select 1 from information_schema.columns
        where table_schema='public' and table_name='bridge_rights_evidence'
          and column_name='legal_evidence_document_id'
      ) as evidence_document_bound,
      exists (
        select 1 from information_schema.columns
        where table_schema='public' and table_name='bridge_loop_publications'
          and column_name='rights_grant_id'
      ) as publications_grant_bound,
      coalesce((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.bridge_rights_evidence'::regclass), false) as rights_evidence_forced_rls,
      has_table_privilege('anon','public.bridge_rights_evidence','SELECT') as anon_evidence_select,
      has_table_privilege('authenticated','public.bridge_rights_evidence','SELECT') as auth_evidence_select,
      has_table_privilege('service_role','public.bridge_rights_evidence','SELECT') as evidence_service_select,
      has_table_privilege('service_role','public.bridge_rights_evidence','INSERT') as evidence_service_insert,
      has_table_privilege('service_role','public.bridge_rights_evidence','UPDATE') as evidence_service_update,
      has_table_privilege('service_role','public.bridge_rights_evidence','DELETE') as evidence_service_delete,
      has_table_privilege('service_role','public.bridge_legal_evidence_documents','SELECT') as documents_service_select,
      has_table_privilege('service_role','public.bridge_legal_evidence_documents','INSERT') as documents_service_insert,
      has_table_privilege('service_role','public.bridge_legal_evidence_documents','UPDATE') as documents_service_update,
      has_table_privilege('service_role','public.bridge_legal_review_events','SELECT') as review_events_service_select,
      has_table_privilege('service_role','public.bridge_legal_review_events','INSERT') as review_events_service_insert,
      exists (
        select 1 from pg_trigger
        where tgrelid='public.bridge_rights_evidence'::regclass
          and tgname='bridge_rights_evidence_grant_binding' and not tgisinternal
      ) as grant_binding_trigger,
      exists (
        select 1 from pg_trigger
        where tgrelid='public.bridge_rights_evidence'::regclass
          and tgname='bridge_verified_rights_evidence_immutability' and not tgisinternal
      ) as evidence_immutability_trigger,
      exists (
        select 1 from pg_constraint
        where conrelid='public.bridge_loop_publications'::regclass
          and conname='bridge_loop_publications_authorization_status_check'
          and pg_get_constraintdef(oid) like '%AUTHORIZED%'
          and pg_get_constraintdef(oid) like '%REVOKED%'
      ) as uppercase_publication_contract,
      (select authorization_status from public.bridge_loop_publications
       where bridge_title_id='candidate-status-migration-title') = 'REVOKED' as lowercase_status_converted,
      exists (select 1 from information_schema.columns where table_schema='public' and table_name='bridge_titles' and column_name='archived_at') as title_archived_at,
      exists (select 1 from information_schema.columns where table_schema='public' and table_name='bridge_titles' and column_name='archived_by') as title_archived_by
  `);
  const v = verification.rows[0];
  const expectedTrue = [
    "rights_evidence", "evidence_documents", "evidence_events", "legal_review_events",
    "documents_grant_bound", "evidence_document_bound", "publications_grant_bound",
    "rights_evidence_forced_rls", "evidence_service_select", "documents_service_select",
    "documents_service_insert", "review_events_service_select",
    "grant_binding_trigger", "evidence_immutability_trigger", "uppercase_publication_contract", "lowercase_status_converted", "title_archived_at", "title_archived_by",
  ];
  const expectedFalse = [
    "anon_evidence_select", "auth_evidence_select",
    "evidence_service_insert", "evidence_service_update", "evidence_service_delete",
    "documents_service_update", "review_events_service_insert",
  ];
  for (const key of expectedTrue) if (v[key] !== true) throw new Error(`Candidate migration assertion failed: ${key} must be true`);
  for (const key of expectedFalse) if (v[key] !== false) throw new Error(`Candidate migration assertion failed: ${key} must be false`);
  console.log("[production-candidate-replay] all seven migrations, draft archival, evidence bindings, RLS, reviewer immutability, service-role boundaries and publication status constraints passed");
} finally {
  client.release();
  await pool.end();
}

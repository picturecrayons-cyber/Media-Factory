#!/usr/bin/env node
/**
 * Replay the PR's Testing-only legal-evidence migrations after the verified
 * Production baseline replay. This is restricted to disposable local Supabase
 * Postgres; it cannot connect to hosted Testing or Production.
 */
import { readdir, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(root, "supabase/testing-migrations");
const databaseUrl = process.env.SUPABASE_REPLAY_DATABASE_URL?.trim();
const expected = [
  "20261129205417_bridge_legal_evidence_vault.sql",
  "20261130111741_bridge_rights_evidence_vault_binding.sql",
  "20261130112408_bridge_loop_publication_status_normalization.sql",
  "20261130112704_bridge_rights_evidence_privilege_hardening.sql",
  "20261130113003_bridge_legal_document_service_role_write_lockdown.sql",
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
  throw new Error("Testing migration replay is restricted to local Supabase Postgres at localhost:55432/postgres");
}

const files = (await readdir(dir)).filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/.test(name)).sort();
if (JSON.stringify(files) !== JSON.stringify(expected)) {
  throw new Error(`Unexpected Testing migration set: ${files.join(", ")}`);
}

const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10000, ssl: false });
const client = await pool.connect();
try {
  const baseline = await client.query(`
    select
      to_regclass('public.bridge_titles') is not null as titles,
      to_regclass('public.bridge_profiles') is not null as profiles,
      to_regclass('public.bridge_rights_grants') is not null as grants,
      to_regclass('public.bridge_rights_evidence') is not null as rights_evidence,
      to_regclass('public.bridge_loop_publications') is not null as publications,
      to_regclass('supabase_migrations.schema_migrations') is not null as migration_ledger
  `);
  const state = baseline.rows[0];
  if (!state.titles || !state.profiles || !state.grants || !state.rights_evidence || !state.publications || !state.migration_ledger) {
    throw new Error("Verified Production migration replay baseline is incomplete for Testing-only migrations");
  }

  for (const name of files) {
    const sql = await readFile(join(dir, name), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("commit");
      console.log(`[testing-migration-replay] applied ${name}`);
    } catch (error) {
      await client.query("rollback");
      throw new Error(`Testing migration failed: ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const verification = await client.query(`
    select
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
      has_table_privilege('service_role','public.bridge_rights_evidence','SELECT') as evidence_service_select,
      has_table_privilege('service_role','public.bridge_rights_evidence','INSERT') as evidence_service_insert,
      has_table_privilege('service_role','public.bridge_rights_evidence','UPDATE') as evidence_service_update,
      has_table_privilege('service_role','public.bridge_rights_evidence','DELETE') as evidence_service_delete,
      has_table_privilege('service_role','public.bridge_legal_evidence_documents','UPDATE') as documents_service_update,
      has_table_privilege('service_role','public.bridge_legal_review_events','INSERT') as review_events_service_insert
  `);
  const v = verification.rows[0];
  const expectedTrue = [
    "evidence_documents", "evidence_events", "legal_review_events",
    "documents_grant_bound", "evidence_document_bound", "publications_grant_bound",
    "rights_evidence_forced_rls", "evidence_service_select", "evidence_service_insert",
  ];
  const expectedFalse = [
    "evidence_service_update", "evidence_service_delete",
    "documents_service_update", "review_events_service_insert",
  ];
  for (const key of expectedTrue) if (v[key] !== true) throw new Error(`Testing migration assertion failed: ${key} must be true`);
  for (const key of expectedFalse) if (v[key] !== false) throw new Error(`Testing migration assertion failed: ${key} must be false`);
  console.log("[testing-migration-replay] all five Testing-only migrations and privilege assertions passed");
} finally {
  client.release();
  await pool.end();
}

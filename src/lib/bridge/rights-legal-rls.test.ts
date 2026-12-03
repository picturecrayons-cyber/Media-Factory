import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const migrationUrl = new URL("../../../docs/security-drafts/20261202_creator_studio_sensitive_rbac.sql", import.meta.url);

test("Creator and Studio authenticated database roles cannot read rights grants or legal cases", async () => {
  const migration = await readFile(migrationUrl, "utf8");
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.bridge_profiles (
        user_id text primary key,
        internal_role text,
        email_verified boolean not null
      );
      create function public.bridge_current_user_id() returns text
      language sql stable security definer set search_path=public as $$
        select p.user_id from public.bridge_profiles p
        where p.user_id=(select auth.uid())::text limit 1
      $$;
      create function public.bridge_current_internal_role() returns text
      language sql stable security definer set search_path=public as $$
        select p.internal_role from public.bridge_profiles p
        where p.user_id=public.bridge_current_user_id()
          and p.email_verified=true limit 1
      $$;
      create table public.bridge_rights_grants (id text primary key, title_id text, evidence text);
      create table public.bridge_legal_cases (id text primary key, title_id text, evidence text);
      alter table public.bridge_rights_grants enable row level security;
      alter table public.bridge_legal_cases enable row level security;
      grant usage on schema public, auth to authenticated;
      grant execute on function auth.uid() to authenticated;
      grant execute on function public.bridge_current_user_id() to authenticated;
      grant execute on function public.bridge_current_internal_role() to authenticated;
      grant select on public.bridge_profiles, public.bridge_rights_grants, public.bridge_legal_cases to authenticated;
      insert into public.bridge_profiles values
        ('00000000-0000-4000-8000-000000000001', null, true),
        ('00000000-0000-4000-8000-000000000002', null, true),
        ('00000000-0000-4000-8000-000000000003', 'legal_reviewer', true),
        ('00000000-0000-4000-8000-000000000004', 'admin', true),
        ('00000000-0000-4000-8000-000000000005', 'super_admin', true),
        ('00000000-0000-4000-8000-000000000006', 'qc_reviewer', true);
      insert into public.bridge_rights_grants values ('g1','title-1','private-rights-evidence');
      insert into public.bridge_legal_cases values ('l1','title-1','private-legal-evidence');
    `);
    await db.exec(migration);
    await db.exec("set role authenticated");
    const cases = [
      ["00000000-0000-4000-8000-000000000001", "Creator", 0],
      ["00000000-0000-4000-8000-000000000002", "Studio", 0],
      ["00000000-0000-4000-8000-000000000003", "Legal Reviewer", 1],
      ["00000000-0000-4000-8000-000000000004", "Admin", 1],
      ["00000000-0000-4000-8000-000000000005", "Super Admin", 1],
      ["00000000-0000-4000-8000-000000000006", "QC Reviewer", 0],
    ] as const;
    for (const [userId, role, expected] of cases) {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
      const grants = await db.query("select count(*)::int as n from public.bridge_rights_grants");
      const legal = await db.query("select count(*)::int as n from public.bridge_legal_cases");
      assert.equal(Number((grants.rows[0] as { n: number } | undefined)?.n), expected, role + " rights grant read scope");
      assert.equal(Number((legal.rows[0] as { n: number } | undefined)?.n), expected, role + " legal case read scope");
    }
    await db.exec("reset role");
  } finally {
    await db.close();
  }
});

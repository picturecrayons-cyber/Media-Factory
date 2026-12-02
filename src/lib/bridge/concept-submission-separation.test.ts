import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("Story / Concept records migrate independently and legacy rows remain payment-unverified", async () => {
  const migration = await readFile(new URL("../../../supabase/migrations/20261203000200_bridge_concept_submission_separation.sql", import.meta.url), "utf8");
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.bridge_profiles(user_id text primary key);
      create table public.bridge_organizations(id uuid primary key);
      create table public.bridge_titles(
        id text primary key, owner_user_id text not null, owner_account_type text not null,
        owner_organization_id uuid, name text not null, language text
      );
      create table public.bridge_story_concept_submissions(
        id uuid primary key, title_id text not null, logline text, synopsis text,
        genre text[], estimated_budget_range text, target_platforms text[],
        treatment_url text, screenplay_url text, curation_status text,
        admin_notes text, created_at timestamptz, updated_at timestamptz
      );
      insert into public.bridge_profiles values ('creator-1'),('studio-1');
      insert into public.bridge_organizations values ('11111111-1111-4111-8111-111111111111');
      insert into public.bridge_titles values
        ('film-1','creator-1','independent_creator',null,'Concept One','Malayalam'),
        ('film-2','studio-1','studio','11111111-1111-4111-8111-111111111111','Concept Two','Tamil');
      insert into public.bridge_story_concept_submissions values
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','film-1','A sufficiently long logline','A sufficiently long synopsis for migration.','{Drama}',null,'{OTT}',null,null,'PENDING',null,now(),now()),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','film-2','Another sufficiently long logline','Another sufficiently long synopsis for migration.','{Drama}',null,'{OTT}',null,null,'UNDER_REVIEW',null,now(),now());
    `);
    await db.exec(migration);
    const legacy = await db.query<{ payment_status: string; legacy_title_id: string; owner_user_id: string }>(
      "select payment_status,legacy_title_id,owner_user_id from public.bridge_concept_submissions order by legacy_title_id"
    );
    assert.equal(legacy.rows.length, 2);
    assert.deepEqual(legacy.rows.map(r => r.payment_status), ["UNVERIFIED", "UNVERIFIED"]);
    assert.deepEqual(legacy.rows.map(r => r.owner_user_id), ["creator-1", "studio-1"]);

    // A new concept is a canonical submission without a bridge_titles row.
    await db.query(`
      insert into public.bridge_concept_submissions
        (owner_user_id,owner_account_type,working_title,logline,synopsis,payment_status)
      values ('creator-1','independent_creator','Independent concept',
        'A new independent concept logline','A new independent concept synopsis.','PENDING')
    `);
    const count = await db.query<{ count: number }>("select count(*)::int as count from public.bridge_concept_submissions where legacy_title_id is null");
    assert.equal(count.rows[0]?.count, 1);

    const access = await db.query<{ rls: boolean }>(`
      select relrowsecurity as rls from pg_class where oid='public.bridge_concept_submissions'::regclass
    `);
    assert.equal(access.rows[0]?.rls, true);
    const publicPrivileges = await db.query<{ has_privilege: boolean }>(`
      select has_table_privilege('authenticated','public.bridge_concept_submissions','select') as has_privilege
    `);
    assert.equal(publicPrivileges.rows[0]?.has_privilege, false);
  } finally {
    await db.close();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20261211110000_bridge_immutable_asset_versions.sql"),
  "utf8",
);
const privilegeMigration = readFileSync(
  join(process.cwd(), "supabase/migrations/20261211130000_bridge_asset_lineage_service_role_privilege_lockdown.sql"),
  "utf8",
);

async function baseDatabase(withTechnicalVersionTable: boolean) {
  const db = new PGlite();
  await db.waitReady;
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(`
    create table bridge_titles (id text primary key);
    create table bridge_assets (
      id text primary key,
      title_id text not null references bridge_titles(id) on delete cascade,
      kind text not null,
      s3_key text not null,
      content_type text,
      byte_size bigint,
      created_by text,
      created_at timestamptz not null default now(),
      checksum_sha256 text
    );
  `);
  if (withTechnicalVersionTable) {
    await db.exec(`
      create table bridge_asset_versions (
        id uuid primary key default gen_random_uuid(),
        title_id text not null references bridge_titles(id) on delete cascade,
        asset_group text not null,
        asset_type text not null,
        version integer not null default 1,
        language text,
        channel_layout text,
        codec text,
        reference_asset_id uuid references bridge_asset_versions(id),
        s3_key text not null,
        checksum_sha256 text,
        byte_size bigint,
        technical_metadata jsonb not null default '{}'::jsonb,
        processing_state text not null default 'PROCESSING',
        created_by text not null,
        created_at timestamptz not null default now()
      );
    `);
  }
  await db.exec(`
    insert into bridge_titles(id) values ('title-a'),('title-b');
    insert into bridge_assets(id,title_id,kind,s3_key,byte_size,created_by,checksum_sha256)
    values
      ('asset-a','title-a','poster','bridge/title-a/poster.jpg',120,'creator-a',repeat('a',64)),
      ('asset-b','title-b','subtitle','bridge/title-b/subtitle.srt',80,'creator-b',repeat('b',64));
  `);
  return db;
}

for (const withTechnicalVersionTable of [true, false]) {
  test(`asset lineage migration preserves the technical register (${withTechnicalVersionTable ? "present" : "absent"})`, async () => {
    const db = await baseDatabase(withTechnicalVersionTable);
    try {
      await db.exec(migration);
      // Reproduce Supabase's broad public-schema default ACL, then prove the
      // follow-up migration narrows service_role to SELECT + INSERT only.
      await db.exec("grant all privileges on table bridge_asset_lineage to service_role;");
      await db.exec(privilegeMigration);
      const privileges = await db.query<{
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
        can_truncate: boolean;
      }>(`select
        has_table_privilege('service_role','public.bridge_asset_lineage','SELECT') as can_select,
        has_table_privilege('service_role','public.bridge_asset_lineage','INSERT') as can_insert,
        has_table_privilege('service_role','public.bridge_asset_lineage','UPDATE') as can_update,
        has_table_privilege('service_role','public.bridge_asset_lineage','DELETE') as can_delete,
        has_table_privilege('service_role','public.bridge_asset_lineage','TRUNCATE') as can_truncate`);
      assert.deepEqual(privileges.rows[0], {
        can_select: true,
        can_insert: true,
        can_update: false,
        can_delete: false,
        can_truncate: false,
      });
      const rows = await db.query<{
        asset_id: string;
        lineage_root_asset_id: string;
        version_number: number;
      }>(`select asset_id,lineage_root_asset_id,version_number
          from bridge_asset_lineage order by asset_id`);
      assert.deepEqual(rows.rows, [
        { asset_id: "asset-a", lineage_root_asset_id: "asset-a", version_number: 1 },
        { asset_id: "asset-b", lineage_root_asset_id: "asset-b", version_number: 1 },
      ]);

      const technical = await db.query<{ table_name: string }>(
        "select table_name from information_schema.tables where table_schema='public' and table_name='bridge_asset_versions'",
      );
      assert.equal(technical.rows.length, withTechnicalVersionTable ? 1 : 0);

      await assert.rejects(
        db.exec("update bridge_asset_lineage set replacement_reason='rewrite' where asset_id='asset-a'"),
        /append-only/,
      );
      await assert.rejects(
        db.exec("delete from bridge_asset_lineage where asset_id='asset-a'"),
        /append-only/,
      );

      await db.exec(`
        insert into bridge_assets(id,title_id,kind,s3_key,created_by,replacement_of_asset_id)
        values ('asset-a-v2','title-a','poster','bridge/title-a/poster-v2.jpg','super-admin','asset-a');
        insert into bridge_asset_lineage
          (asset_id,lineage_root_asset_id,version_number,supersedes_asset_id,replacement_reason,created_by)
        values ('asset-a-v2','asset-a',2,'asset-a','Replacement reason approved for test','super-admin');
      `);
      const versions = await db.query<{ version_number: number; supersedes_asset_id: string | null }>(
        "select version_number,supersedes_asset_id from bridge_asset_lineage where lineage_root_asset_id='asset-a' order by version_number",
      );
      assert.deepEqual(versions.rows, [
        { version_number: 1, supersedes_asset_id: null },
        { version_number: 2, supersedes_asset_id: "asset-a" },
      ]);
    } finally {
      await db.close();
    }
  });
}

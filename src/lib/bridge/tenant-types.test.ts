import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { test } from "node:test";

const migration = await readFile(
  join(process.cwd(), "supabase/migrations/20261211120000_bridge_organization_tenant_types.sql"),
  "utf8",
);

test("tenant type migration classifies the legacy platform owner and preserves studio tenants", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.bridge_organizations (
        id text primary key,
        legal_name text not null,
        normalized_name text not null,
        status text not null
      );
      insert into public.bridge_organizations (id, legal_name, normalized_name, status)
      values
        ('platform', 'STREAMVISTA OPC PVT LTD', 'streamvista-opc', 'active'),
        ('studio', 'Waferer Films', 'waferer-films', 'active');
    `);
    await db.exec(migration);
    const rows = await db.query(
      "select id, organization_type from public.bridge_organizations order by id",
    );
    assert.deepEqual(rows.rows, [
      { id: "platform", organization_type: "internal" },
      { id: "studio", organization_type: "studio" },
    ]);
  } finally {
    await db.close();
  }
});

test("tenant type migration is safe when Testing already has the organization_type column", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.bridge_organizations (
        id text primary key,
        legal_name text not null,
        normalized_name text not null,
        status text not null,
        organization_type text not null default 'studio',
        constraint bridge_organizations_type_check
          check (organization_type in ('creator', 'studio', 'buyer', 'internal'))
      );
      insert into public.bridge_organizations (id, legal_name, normalized_name, status, organization_type)
      values ('existing', 'Existing Studio', 'existing-studio', 'active', 'studio');
    `);
    await db.exec(migration);
    await db.exec(`
      insert into public.bridge_organizations (id, legal_name, normalized_name, status, organization_type)
      values ('buyer', 'Example Buyer', 'example-buyer', 'active', 'buyer');
      update public.bridge_organizations set organization_type = 'investor' where id = 'buyer';
    `);
    const rows = await db.query(
      "select id, organization_type from public.bridge_organizations order by id",
    );
    assert.deepEqual(rows.rows, [
      { id: "buyer", organization_type: "investor" },
      { id: "existing", organization_type: "studio" },
    ]);
    await assert.rejects(
      db.exec("update public.bridge_organizations set organization_type = 'unknown' where id = 'buyer'"),
    );
  } finally {
    await db.close();
  }
});

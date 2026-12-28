import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const migrationPath = "supabase/migrations/20261229053000_bridge_customer_workspace_storage_foundation.sql";

test("workspace storage foundation is isolated, server-only, and seeds no live plans", async () => {
  const db = new PGlite();
  try {
    await db.waitReady;
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await db.exec(readFileSync(join(process.cwd(), "migrations/0004_bridge.sql"), "utf8"));
    await db.exec(readFileSync(join(process.cwd(), "migrations/0021_bridge_organizations.sql"), "utf8"));
    await db.exec(readFileSync(join(process.cwd(), migrationPath), "utf8"));

    const plans = await db.query<{ count: number }>(
      "select count(*)::int as count from public.bridge_storage_plans",
    );
    assert.equal(plans.rows[0]?.count, 0);

    const security = await db.query<{
      relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean;
    }>(
      `select relname,relrowsecurity,relforcerowsecurity
         from pg_class
        where relnamespace='public'::regnamespace
          and relname = any($1::text[])
        order by relname`,
      [[
        "bridge_storage_plans",
        "bridge_storage_entitlements",
        "bridge_storage_upload_reservations",
        "bridge_storage_objects",
        "bridge_storage_usage_events",
      ]],
    );
    assert.equal(security.rows.length, 5);
    for (const row of security.rows) {
      assert.equal(row.relrowsecurity, true, row.relname);
      assert.equal(row.relforcerowsecurity, true, row.relname);
      const anonRead = await db.query<{ allowed: boolean }>(
        "select has_table_privilege('anon',$1,'select') as allowed",
        [`public.${row.relname}`],
      );
      const authenticatedRead = await db.query<{ allowed: boolean }>(
        "select has_table_privilege('authenticated',$1,'select') as allowed",
        [`public.${row.relname}`],
      );
      const serviceRead = await db.query<{ allowed: boolean }>(
        "select has_table_privilege('service_role',$1,'select') as allowed",
        [`public.${row.relname}`],
      );
      assert.equal(anonRead.rows[0]?.allowed, false, row.relname);
      assert.equal(authenticatedRead.rows[0]?.allowed, false, row.relname);
      assert.equal(serviceRead.rows[0]?.allowed, true, row.relname);
    }

    const columns = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='bridge_storage_objects'`,
    );
    const names = new Set(columns.rows.map((row) => row.column_name));
    assert.equal(names.has("object_key"), true);
    assert.equal(names.has("byte_size"), true);
    assert.equal(names.has("owner_user_id"), true);
    assert.equal(names.has("organization_id"), true);
    assert.equal(names.has("title_id"), false, "workspace objects must not be title-ingest assets");
  } finally {
    await db.close();
  }
});

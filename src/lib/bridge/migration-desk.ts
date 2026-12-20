import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { dbSource, getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import {
  MIGRATION_REGISTRY,
  assessMigration,
  canApplyMigrations,
  findMigration,
  type MigrationStatus,
  type RegisteredMigration,
} from "./migration-registry-core";

/**
 * Unified Super Admin "Database updates" desk — status + manual fallback.
 *
 * Registered migrations are applied AUTOMATICALLY on the first database
 * use after a production deploy (migration-auto.ts, wired in getSql).
 * This desk shows the real applied/pending status, verified by reading
 * the schema back, and keeps an Apply + Confirm button only as a retry
 * fallback if an automatic pass ever fails. Free route — the Bridge
 * server runtime already holds the production database connection; no
 * SQL Editor step, no paid service.
 *
 * Safety contract (same as story-credits-migration.ts):
 * - Verified Super Admin only, checked server-side on every call.
 * - No arbitrary SQL: client sends only a registered migration id and a
 *   literal confirm; statements are hardcoded and idempotent.
 * - Refused on Vercel Preview and on the PGLite fallback.
 * - Transactional, advisory-locked, verification read-back inside the
 *   transaction; failure rolls everything back.
 * - Already-applied migrations are a no-op that only report status.
 * - Audit-logged in bridge_audit_logs + _migrations ledger, same tx.
 */

export type { MigrationStatus };

async function readCounts(sql: Sql, migration: RegisteredMigration) {
  const v = migration.verify;
  const rows = await sql.query<{
    tables: number | string;
    columns: number | string;
    indexes: number | string;
    policies: number | string;
    rls: number | string;
    constraints: number | string;
  }>(
    `select
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r' and c.relname = any($1::text[])) as tables,
       (select count(*) from information_schema.columns
         where table_schema = 'public'
           and (table_name, column_name) in (select * from unnest($2::text[], $3::text[]))) as columns,
       (select count(*) from pg_indexes
         where schemaname = 'public' and indexname = any($4::text[])) as indexes,
       (select count(*) from pg_policies pol
         join unnest($5::text[], $9::text[]) as spec(tbl, name)
           on pol.tablename = spec.tbl and pol.policyname = spec.name
         where pol.schemaname = 'public') as policies,
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
           and c.relname = any($1::text[])) as rls,
       (select count(*) from pg_constraint con
          join pg_class c on c.oid = con.conrelid
          join pg_namespace n on n.oid = c.relnamespace
          join unnest($6::text[], $7::text[], $8::text[])
            as spec(tbl, name, needle)
            on c.relname = spec.tbl and con.conname = spec.name
           and pg_get_constraintdef(con.oid) like '%' || spec.needle || '%'
         where n.nspname = 'public') as constraints`,
    [
      [...v.tables],
      v.columns.map((c) => c[0]),
      v.columns.map((c) => c[1]),
      [...v.indexes],
      v.policies.map((pol) => pol[0]),
      (v.constraints ?? []).map((c) => c.table),
      (v.constraints ?? []).map((c) => c.name),
      (v.constraints ?? []).map((c) => c.definitionIncludes),
      v.policies.map((pol) => pol[1]),
    ],
  );
  const row = rows[0];
  return {
    tables: Number(row.tables),
    columns: Number(row.columns),
    indexes: Number(row.indexes),
    policies: Number(row.policies),
    rls: Number(row.rls),
    constraints: Number(row.constraints),
  };
}

async function readStatus(sql: Sql, migration: RegisteredMigration): Promise<MigrationStatus> {
  return assessMigration(migration, await readCounts(sql, migration));
}

async function requireSuperAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canApplyMigrations(actor)) {
    throw new Error("Super Admin access required");
  }
  return actor;
}

export const getMigrationDeskStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    const migrations: MigrationStatus[] = [];
    for (const migration of MIGRATION_REGISTRY) {
      migrations.push(await readStatus(sql, migration));
    }
    return { migrations };
  });

const applySchema = z.object({
  migrationId: z.string().min(1).max(200),
  confirm: z.literal(true),
});

export const applyRegisteredMigration = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(applySchema)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId);
    const migration = findMigration(data.migrationId);
    if (!migration) {
      throw new Error("Unknown migration. Only registered migrations can be applied here.");
    }
    if (process.env.VERCEL_ENV === "preview") {
      throw new Error("Refused on Preview: migrations are applied from production only.");
    }
    if (dbSource !== "postgres") {
      throw new Error("Refused: no production Postgres binding in this environment.");
    }
    const sql = await getSql();
    const before = await readStatus(sql, migration);
    if (before.applied) {
      return { ...before, alreadyApplied: true };
    }
    const after = await sql.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(hashtext($1))", [migration.id]);
      const recheck = await readStatus(tx, migration);
      if (recheck.applied) return recheck;
      for (const statement of migration.statements) {
        await tx.query(statement);
      }
      const verified = await readStatus(tx, migration);
      if (!verified.applied) {
        throw new Error("Migration verification failed; transaction rolled back.");
      }
      await tx.query(
        "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
      );
      await tx.query(
        "insert into _migrations (name) values ($1) on conflict (name) do nothing",
        [`${migration.id}.sql`],
      );
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "migration.applied",
          entityType: "database_migration",
          entityId: migration.id,
          metadata: { via: "super_admin_database_updates", verified },
        },
        tx,
      );
      return verified;
    });
    return { ...after, alreadyApplied: false };
  });

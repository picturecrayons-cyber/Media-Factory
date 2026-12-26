import type { Sql } from "@/lib/db";
import {
  MIGRATION_REGISTRY,
  assessMigration,
  type MigrationStatus,
  type RegisteredMigration,
} from "./migration-registry-core";
import { isAutoApplyMigration } from "./migration-auto-core";

/**
 * Automatic application of registered migrations.
 *
 * Trigger: the first database use in a production process (see getSql in
 * src/lib/db.ts). A deploy therefore brings the schema with it — nobody
 * has to open Database Updates and click Apply before a feature works.
 *
 * Safety contract (same statements as the manual desk, no new SQL):
 * - Only hardcoded, idempotent, registered statements ever run.
 * - One transaction per migration, advisory-locked per migration id, so
 *   concurrent instances (bridge + media-factory, scale-out) cannot
 *   double-apply; the loser rechecks inside the lock and no-ops.
 * - Verification read-back inside the transaction; failure rolls back.
 * - `_migrations` ledger + bridge_audit_logs row (system actor) in the
 *   same transaction as the change.
 * - Already-applied migrations are a no-op. The common case (nothing
 *   pending) costs one snapshot query per process.
 */

export interface AutoMigrationResult {
  checked: number;
  appliedNow: string[];
  alreadyApplied: string[];
}

interface SchemaSnapshot {
  tables: Set<string>;
  columns: Set<string>;
  indexes: Set<string>;
  policies: Set<string>;
  rlsTables: Set<string>;
  constraints: Set<string>;
}

/** One query describing every object any registered migration verifies. */
async function readSchemaSnapshot(sql: Sql): Promise<SchemaSnapshot> {
  const rows = await sql.query<{ kind: string; name: string }>(
    `select 'table' as kind, c.relname::text as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
     union all
     select 'rls', c.relname::text
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
     union all
     select 'column', table_name || '.' || column_name
       from information_schema.columns where table_schema = 'public'
     union all
     select 'index', indexname from pg_indexes where schemaname = 'public'
     union all
     select 'policy', tablename || '.' || policyname from pg_policies where schemaname = 'public'
     union all
     select 'constraint',
            c.relname || '.' || con.conname || '=' || pg_get_constraintdef(con.oid)
       from pg_constraint con
       join pg_class c on c.oid = con.conrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'`,
  );
  const snapshot: SchemaSnapshot = {
    tables: new Set(),
    columns: new Set(),
    indexes: new Set(),
    policies: new Set(),
    rlsTables: new Set(),
    constraints: new Set(),
  };
  for (const row of rows) {
    if (row.kind === "table") snapshot.tables.add(row.name);
    else if (row.kind === "rls") snapshot.rlsTables.add(row.name);
    else if (row.kind === "column") snapshot.columns.add(row.name);
    else if (row.kind === "index") snapshot.indexes.add(row.name);
    else if (row.kind === "policy") snapshot.policies.add(row.name);
    else if (row.kind === "constraint") snapshot.constraints.add(row.name);
  }
  return snapshot;
}

function assessFromSnapshot(
  migration: RegisteredMigration,
  snapshot: SchemaSnapshot,
): MigrationStatus {
  const v = migration.verify;
  return assessMigration(migration, {
    tables: v.tables.filter((t) => snapshot.tables.has(t)).length,
    columns: v.columns.filter(([t, c]) => snapshot.columns.has(`${t}.${c}`)).length,
    indexes: v.indexes.filter((i) => snapshot.indexes.has(i)).length,
    policies: v.policies.filter(([t, p]) => snapshot.policies.has(`${t}.${p}`)).length,
    rls: v.tables.filter((t) => snapshot.rlsTables.has(t)).length,
    constraints: (v.constraints ?? []).filter((spec) =>
      [...snapshot.constraints].some(
        (entry) =>
          entry.startsWith(`${spec.table}.${spec.name}=`) &&
          entry.includes(spec.definitionIncludes),
      ),
    ).length,
  });
}

async function applyOne(
  sql: Sql,
  migration: RegisteredMigration,
): Promise<boolean> {
  return sql.transaction(async (tx) => {
    // Same lock key as the manual Database Updates desk (migration.id),
    // so a manual retry and an automatic pass can never run concurrently.
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [
      migration.id,
    ]);
    // Recheck under the lock: another instance may have just applied it.
    const recheck = assessFromSnapshot(migration, await readSchemaSnapshot(tx));
    if (recheck.applied) return false;
    for (const statement of migration.statements) {
      await tx.query(statement);
    }
    const verified = assessFromSnapshot(migration, await readSchemaSnapshot(tx));
    if (!verified.applied) {
      throw new Error(
        `Auto-migration ${migration.id} verification failed; transaction rolled back.`,
      );
    }
    await tx.query(
      "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    await tx.query(
      "insert into _migrations (name) values ($1) on conflict (name) do nothing",
      [`${migration.id}.sql`],
    );
    await tx.query(
      `insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
       values ($1, $2, $3, $4, $5)`,
      [
        "system:auto-migration",
        "migration.applied",
        "database_migration",
        migration.id,
        JSON.stringify({
          via: "automatic_on_deploy_first_request",
          verified,
        }),
      ],
    );
    return true;
  });
}

/**
 * Apply every pending auto-eligible registered migration, in registry order.
 * Manual-only candidates remain in the registry for the authenticated desk.
 * Throws on the first failure (earlier migrations in the pass stay
 * applied — each is its own transaction); the caller logs and retries
 * after a cooldown, and the manual desk remains as a fallback.
 */
export async function applyPendingRegisteredMigrations(
  sql: Sql,
): Promise<AutoMigrationResult> {
  const autoApplyMigrations = MIGRATION_REGISTRY.filter(isAutoApplyMigration);
  const snapshot = await readSchemaSnapshot(sql);
  const result: AutoMigrationResult = {
    checked: autoApplyMigrations.length,
    appliedNow: [],
    alreadyApplied: [],
  };
  for (const migration of autoApplyMigrations) {
    if (assessFromSnapshot(migration, snapshot).applied) {
      result.alreadyApplied.push(migration.id);
      continue;
    }
    const applied = await applyOne(sql, migration);
    if (applied) {
      result.appliedNow.push(migration.id);
      console.log(`[db] auto-applied registered migration ${migration.id}`);
    } else {
      result.alreadyApplied.push(migration.id);
    }
  }
  return result;
}

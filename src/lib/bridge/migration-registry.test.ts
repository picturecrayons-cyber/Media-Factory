import assert from "node:assert/strict";
import test from "node:test";
import {
  MIGRATION_REGISTRY,
  assessMigration,
  canApplyMigrations,
  findMigration,
  isSafeMigrationStatement,
} from "./migration-registry-core.ts";

test("registry ids are unique and findable", () => {
  const ids = MIGRATION_REGISTRY.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.equal(findMigration(id)?.id, id);
  assert.equal(findMigration("20260101000000_not_registered"), null);
});

test("every registered statement is safe idempotent DDL", () => {
  for (const migration of MIGRATION_REGISTRY) {
    assert.ok(migration.statements.length > 0, migration.id);
    for (const statement of migration.statements) {
      assert.ok(
        isSafeMigrationStatement(statement),
        `${migration.id}: unsafe statement: ${statement.slice(0, 80)}`,
      );
    }
  }
});

test("unsafe statements are rejected", () => {
  assert.equal(isSafeMigrationStatement("insert into t values (1)"), false);
  assert.equal(isSafeMigrationStatement("delete from t"), false);
  assert.equal(isSafeMigrationStatement("drop table t"), false);
  assert.equal(isSafeMigrationStatement("alter table t drop column c"), false);
});

test("assessment requires every verification check", () => {
  const migration = MIGRATION_REGISTRY[1];
  const full = {
    tables: migration.verify.tables.length,
    columns: migration.verify.columns.length,
    indexes: migration.verify.indexes.length,
    policies: migration.verify.policies.length,
    rls: migration.verify.tables.length,
  };
  assert.equal(assessMigration(migration, full).applied, true);
  assert.equal(
    assessMigration(migration, { ...full, tables: full.tables - 1 }).applied,
    false,
  );
  // Policies present but RLS disabled must not read as applied.
  assert.equal(assessMigration(migration, { ...full, rls: 0 }).applied, false);
  assert.equal(
    assessMigration(migration, { tables: 0, columns: 0, indexes: 0, policies: 0, rls: 0 }).applied,
    false,
  );
});

test("only verified Super Admin can apply", () => {
  assert.equal(canApplyMigrations({ internalRole: "super_admin", emailVerified: true }), true);
  assert.equal(canApplyMigrations({ internalRole: "super_admin", emailVerified: false }), false);
  assert.equal(canApplyMigrations({ internalRole: "admin", emailVerified: true }), false);
  assert.equal(canApplyMigrations({ internalRole: null, emailVerified: true }), false);
});

/**
 * Post-deploy verification guard (2026-12-20 audit): "Applied ✓" must mean
 * every object a migration creates is read back from the database. If a
 * statement creates a table/index/policy/column/constraint that the verify
 * spec does not check, the desk could report Applied while that object is
 * missing — this test fails instead.
 */
test("verify spec covers every object the statements create", () => {
  for (const migration of MIGRATION_REGISTRY) {
    const v = migration.verify;
    for (const raw of migration.statements) {
      const stmt = raw.replace(/\s+/g, " ").toLowerCase();
      const table = stmt.match(/^create table if not exists public\.([a-z0-9_]+)/);
      if (table) {
        assert.ok(v.tables.includes(table[1]), `${migration.id}: table ${table[1]} not verified`);
        // At least one key column of each created table is read back, so a
        // pre-existing table with the wrong shape cannot read as applied.
        assert.ok(
          v.columns.some(([t]) => t === table[1]),
          `${migration.id}: no column of ${table[1]} verified`,
        );
      }
      const index = stmt.match(/^create (?:unique )?index if not exists ([a-z0-9_]+)/);
      if (index) {
        assert.ok(v.indexes.includes(index[1]), `${migration.id}: index ${index[1]} not verified`);
      }
      const policy = stmt.match(/^create policy ([a-z0-9_]+) on public\.([a-z0-9_]+)/);
      if (policy) {
        assert.ok(
          v.policies.some(([t, n]) => t === policy[2] && n === policy[1]),
          `${migration.id}: policy ${policy[1]} on ${policy[2]} not verified`,
        );
      }
      const alter = stmt.match(/^alter table public\.([a-z0-9_]+)/);
      if (alter) {
        for (const col of stmt.matchAll(/add column if not exists ([a-z0-9_]+)/g)) {
          assert.ok(
            v.columns.some(([t, c]) => t === alter[1] && c === col[1]),
            `${migration.id}: column ${alter[1]}.${col[1]} not verified`,
          );
        }
        const constraint = stmt.match(/add constraint ([a-z0-9_]+)/);
        if (constraint) {
          assert.ok(
            (v.constraints ?? []).some(
              (c) => c.table === alter[1] && c.name === constraint[1],
            ),
            `${migration.id}: constraint ${constraint[1]} not verified`,
          );
        }
      }
    }
  }
});

test("all thirteen registered migrations are present", () => {
  assert.equal(MIGRATION_REGISTRY.length, 13);
});

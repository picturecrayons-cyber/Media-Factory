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

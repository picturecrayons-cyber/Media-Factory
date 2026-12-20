import assert from "node:assert/strict";
import test from "node:test";
import {
  autoMigrationRetryDue,
  pendingMigrationIds,
  shouldAutoApplyMigrations,
} from "./migration-auto-core.ts";
import {
  MIGRATION_REGISTRY,
  assessMigration,
  findMigration,
} from "./migration-registry-core.ts";

test("auto-apply runs in production only, with a kill switch", () => {
  assert.equal(shouldAutoApplyMigrations({ VERCEL_ENV: "production" }), true);
  assert.equal(shouldAutoApplyMigrations({ VERCEL_ENV: "preview" }), false);
  assert.equal(shouldAutoApplyMigrations({ VERCEL_ENV: "development" }), false);
  assert.equal(shouldAutoApplyMigrations({}), false);
  assert.equal(
    shouldAutoApplyMigrations({
      VERCEL_ENV: "production",
      BRIDGE_AUTO_MIGRATIONS: "off",
    }),
    false,
  );
  assert.equal(
    shouldAutoApplyMigrations({ BRIDGE_AUTO_MIGRATIONS: "on" }),
    true,
  );
});

test("pending ids keep registry order", () => {
  assert.deepEqual(
    pendingMigrationIds([
      { id: "a", applied: true },
      { id: "b", applied: false },
      { id: "c", applied: false },
    ]),
    ["b", "c"],
  );
});

test("failed pass retries only after the cooldown", () => {
  assert.equal(autoMigrationRetryDue(null, 1_000), true);
  assert.equal(autoMigrationRetryDue(1_000, 2_000), false);
  assert.equal(autoMigrationRetryDue(1_000, 61_000), true);
});

test("licence schedule migration is pending until the constraint is replaced", () => {
  const migration = findMigration("20261219180000_bridge_licence_schedule_fix");
  assert.ok(migration);
  // Table, columns and index already exist in production, but the OLD
  // constraint is still in place — this must NOT read as applied
  // (that false "applied" is what blocked owner signing on 2026-12-19).
  const before = assessMigration(migration, {
    tables: migration.verify.tables.length,
    columns: migration.verify.columns.length,
    indexes: migration.verify.indexes.length,
    policies: 0,
    rls: 0,
    constraints: 0,
  });
  assert.equal(before.applied, false);
  const after = assessMigration(migration, {
    tables: migration.verify.tables.length,
    columns: migration.verify.columns.length,
    indexes: migration.verify.indexes.length,
    policies: 0,
    rls: 0,
    constraints: 1,
  });
  assert.equal(after.applied, true);
});

test("every registered migration can be assessed from a snapshot", () => {
  for (const migration of MIGRATION_REGISTRY) {
    const status = assessMigration(migration, {
      tables: 0,
      columns: 0,
      indexes: 0,
      policies: 0,
      rls: 0,
      constraints: 0,
    });
    assert.equal(status.id, migration.id);
  }
});

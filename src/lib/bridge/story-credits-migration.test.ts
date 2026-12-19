import assert from "node:assert/strict";
import test from "node:test";
import {
  STORY_CREDITS_MIGRATION_ID,
  STORY_CREDITS_MIGRATION_STATEMENTS,
  assessStoryCreditsMigration,
  canApplyStoryCreditsMigration,
} from "./story-credits-migration-core.ts";

test("only a verified Super Admin may apply the migration", () => {
  assert.equal(
    canApplyStoryCreditsMigration({ internalRole: "super_admin", emailVerified: true }),
    true,
  );
  assert.equal(
    canApplyStoryCreditsMigration({ internalRole: "super_admin", emailVerified: false }),
    false,
  );
  for (const role of ["admin", "legal_reviewer", "qc_reviewer", "finance", "viewer", null]) {
    assert.equal(
      canApplyStoryCreditsMigration({ internalRole: role, emailVerified: true }),
      false,
      String(role),
    );
  }
});

test("assessment requires table, 3 link columns, RLS, deny policy, 2 indexes", () => {
  const full = assessStoryCreditsMigration({
    table_exists: true,
    link_columns: 3,
    rls_enabled: true,
    deny_policies: 1,
    indexes: 2,
  });
  assert.equal(full.applied, true);
  assert.equal(full.migrationId, STORY_CREDITS_MIGRATION_ID);

  const missing = assessStoryCreditsMigration({
    table_exists: false,
    link_columns: 0,
    rls_enabled: false,
    deny_policies: 0,
    indexes: 0,
  });
  assert.equal(missing.applied, false);

  // Partial state (e.g. table created by hand, columns missing) is not applied.
  const partial = assessStoryCreditsMigration({
    table_exists: true,
    link_columns: 1,
    rls_enabled: true,
    deny_policies: 1,
    indexes: 2,
  });
  assert.equal(partial.applied, false);
});

test("hardcoded statements are idempotent and contain no destructive DDL", () => {
  const joined = STORY_CREDITS_MIGRATION_STATEMENTS.join("\n").toLowerCase();
  assert.match(joined, /create table if not exists public\.bridge_story_concept_credits/);
  assert.match(joined, /add column if not exists credit_id/);
  assert.match(joined, /add column if not exists payment_id/);
  assert.match(joined, /add column if not exists submission_source/);
  assert.match(joined, /enable row level security/);
  assert.doesNotMatch(joined, /drop table|truncate|delete from|alter table .* drop column/);
  // Every statement is a single fixed statement: no client input can enter.
  for (const statement of STORY_CREDITS_MIGRATION_STATEMENTS) {
    assert.doesNotMatch(statement, /\$\d|\?/);
  }
});

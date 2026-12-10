import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolveStagingOnlyConnection } from "./staging-rbac-env.mjs";

const source = readFileSync(new URL("./staging-rbac-smoke.mjs", import.meta.url), "utf8");
const envGuardSource = readFileSync(new URL("./staging-rbac-env.mjs", import.meta.url), "utf8");

const TESTING_REF = "jbymleftneggcgutlcqu";
const TESTING_URL = `https://${TESTING_REF}.supabase.co`;
const TESTING_DATABASE_URL = `postgresql://postgres:unit-test-only@db.${TESTING_REF}.supabase.co:5432/postgres`;

test("staging RBAC smoke guard is pinned to the approved Testing DB", () => {
  assert.match(envGuardSource, /const REQUIRED_PROJECT_REF = "jbymleftneggcgutlcqu"/);
  assert.doesNotMatch(envGuardSource, /bbtrosuwisnxacuxvegt/);
  assert.match(envGuardSource, /database host\/user does not prove the exact Testing project/);
  assert.match(envGuardSource, /BRIDGE_DATABASE_TARGET must equal staging/);
});

test("existing branch-scoped Vercel Testing env names are accepted", () => {
  const resolved = resolveStagingOnlyConnection({
    BRIDGE_DATABASE_TARGET: "staging",
    SUPABASE_URL: TESTING_URL,
    DATABASE_URL: TESTING_DATABASE_URL,
  });
  assert.equal(resolved, TESTING_DATABASE_URL);
});

test("explicit smoke-test env names remain supported", () => {
  const resolved = resolveStagingOnlyConnection({
    BRIDGE_DATABASE_TARGET: "staging",
    BRIDGE_STAGING_PROJECT_REF: TESTING_REF,
    BRIDGE_STAGING_SUPABASE_URL: TESTING_URL,
    BRIDGE_STAGING_DATABASE_URL: TESTING_DATABASE_URL,
  });
  assert.equal(resolved, TESTING_DATABASE_URL);
});

test("Production target is rejected before using any database connection", () => {
  assert.throws(
    () => resolveStagingOnlyConnection({
      BRIDGE_DATABASE_TARGET: "production",
      SUPABASE_URL: TESTING_URL,
      DATABASE_URL: TESTING_DATABASE_URL,
    }),
    /BRIDGE_DATABASE_TARGET must equal staging/,
  );
});

test("wrong Supabase project URL is rejected", () => {
  assert.throws(
    () => resolveStagingOnlyConnection({
      BRIDGE_DATABASE_TARGET: "staging",
      SUPABASE_URL: "https://another-project.supabase.co",
      DATABASE_URL: TESTING_DATABASE_URL,
    }),
    /exact approved Testing project/,
  );
});

test("wrong database host is rejected", () => {
  assert.throws(
    () => resolveStagingOnlyConnection({
      BRIDGE_DATABASE_TARGET: "staging",
      SUPABASE_URL: TESTING_URL,
      DATABASE_URL: "postgresql://postgres:unit-test-only@db.another-project.supabase.co:5432/postgres",
    }),
    /database host\/user does not prove the exact Testing project/,
  );
});

test("required schema preflight happens before fixture transaction begins", () => {
  const preflight = source.indexOf("const requiredTables = await client.query");
  const begin = source.indexOf('await client.query("BEGIN")');
  const seed = source.indexOf("seedStagingRbacFixtures(client)");
  assert.ok(preflight >= 0, "read-only required-table preflight must exist");
  assert.ok(begin > preflight, "transaction must begin only after preflight");
  assert.ok(seed > begin, "synthetic fixture writes must occur only after preflight");
  assert.match(source, /No transaction or fixture writes were started/);
});

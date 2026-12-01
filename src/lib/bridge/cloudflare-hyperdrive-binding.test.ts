import assert from "node:assert/strict";
import test from "node:test";
import { resolveBridgeHyperdriveConnectionString } from "./cloudflare-hyperdrive-binding.ts";

const testingEnv = {
  BRIDGE_DATABASE_TARGET: "testing",
  BRIDGE_TESTING_SUPABASE_REF: "jbymleftneggcgutlcqu",
  SUPABASE_URL: "https://jbymleftneggcgutlcqu.supabase.co",
  HYPERDRIVE: { connectionString: "postgresql://preview:secret@hyperdrive.example:5432/bridge" },
};

test("accepts the approved Testing project and Hyperdrive PostgreSQL binding", () => {
  assert.equal(
    resolveBridgeHyperdriveConnectionString(testingEnv),
    testingEnv.HYPERDRIVE.connectionString,
  );
});

test("rejects missing or non-testing target", () => {
  assert.throws(
    () => resolveBridgeHyperdriveConnectionString({ ...testingEnv, BRIDGE_DATABASE_TARGET: "production" }),
    /requires BRIDGE_DATABASE_TARGET=testing/,
  );
});

test("rejects the Production project reference", () => {
  assert.throws(
    () => resolveBridgeHyperdriveConnectionString({
      ...testingEnv,
      BRIDGE_TESTING_SUPABASE_REF: "mlmgugivsyoxzdgwkbpu",
    }),
    /restricted to the approved Supabase Testing project/,
  );
});

test("rejects a Supabase URL that does not match the Testing project", () => {
  assert.throws(
    () => resolveBridgeHyperdriveConnectionString({
      ...testingEnv,
      SUPABASE_URL: "https://mlmgugivsyoxzdgwkbpu.supabase.co",
    }),
    /does not identify the approved Testing project/,
  );
});

test("rejects a missing Hyperdrive binding", () => {
  assert.throws(
    () => resolveBridgeHyperdriveConnectionString({ ...testingEnv, HYPERDRIVE: undefined }),
    /HYPERDRIVE binding is missing/,
  );
});

test("rejects a non-PostgreSQL Hyperdrive URL", () => {
  assert.throws(
    () => resolveBridgeHyperdriveConnectionString({
      ...testingEnv,
      HYPERDRIVE: { connectionString: "https://example.invalid" },
    }),
    /must use PostgreSQL/,
  );
});

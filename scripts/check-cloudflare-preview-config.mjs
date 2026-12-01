import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveBridgeDatabaseUrl } from "../src/lib/bridge/database-binding.ts";
import { resolveBridgeHyperdriveConnectionString } from "../src/lib/bridge/cloudflare-hyperdrive-binding.ts";

const workerConfigText = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const workerEntry = await readFile(new URL("../src/worker.ts", import.meta.url), "utf8");
const sharedServerEntry = await readFile(new URL("../src/server.ts", import.meta.url), "utf8");
assert.match(workerEntry, /cloudflare:workers/);
assert.doesNotMatch(sharedServerEntry, /cloudflare:workers/);
const workerConfig = JSON.parse(workerConfigText.replace(/^\s*\/\/.*$/gm, ""));
assert.equal(workerConfig.name, "crayons-bridge-preview");
assert.equal(workerConfig.main, "src/worker.ts");
assert.equal(workerConfig.workers_dev, true);
assert.equal(workerConfig.routes, undefined, "Preview must not attach custom domains or routes");
assert.equal(workerConfig.env?.production, undefined, "Preview config must not create a Production environment");

const stagingRef = "jbymleftneggcgutlcqu";
const stagingUrl = `https://${stagingRef}.supabase.co`;
const directStagingDb = `postgresql://postgres:fixture@db.${stagingRef}.supabase.co:5432/postgres`;
const productionRef = "mlmgugivsyoxzdgwkbpu";
const productionDb = `postgresql://postgres:fixture@db.${productionRef}.supabase.co:5432/postgres`;

assert.equal(
  resolveBridgeDatabaseUrl({ BRIDGE_DATABASE_TARGET: "production", DATABASE_URL: productionDb, SUPABASE_URL: stagingUrl }),
  productionDb,
  "Current resolver must not be assumed to reject a Cloudflare production target; the new adapter must enforce this before calling it",
);
assert.throws(
  () => resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", DATABASE_URL: productionDb, SUPABASE_URL: stagingUrl }),
  /BRIDGE_DATABASE_TARGET must explicitly equal staging/,
  "Existing Vercel Preview guard must remain fail-closed",
);
assert.equal(
  resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", BRIDGE_DATABASE_TARGET: "staging", DATABASE_URL: directStagingDb, SUPABASE_URL: stagingUrl }),
  directStagingDb,
  "Existing Vercel Testing DB binding should still be accepted",
);
assert.throws(
  () => resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", BRIDGE_DATABASE_TARGET: "staging", DATABASE_URL: productionDb, SUPABASE_URL: stagingUrl }),
  /does not match the configured STAGING Supabase project/,
  "Existing Vercel Preview must reject a database URL for the Production project",
);

console.log("PASS: dedicated workers.dev Worker config has no custom domain/route.");
console.log("PASS: existing Vercel Preview staging guard remains unchanged.");
const hyperdriveTesting = {
  BRIDGE_DATABASE_TARGET: "testing",
  BRIDGE_TESTING_SUPABASE_REF: stagingRef,
  SUPABASE_URL: stagingUrl,
  HYPERDRIVE: { connectionString: "postgresql://preview:fixture@hyperdrive.example:5432/bridge" },
};
assert.equal(
  resolveBridgeHyperdriveConnectionString(hyperdriveTesting),
  hyperdriveTesting.HYPERDRIVE.connectionString,
  "Cloudflare Preview must accept only the configured Testing Hyperdrive binding",
);
assert.throws(
  () => resolveBridgeHyperdriveConnectionString({
    ...hyperdriveTesting,
    BRIDGE_TESTING_SUPABASE_REF: productionRef,
    SUPABASE_URL: `https://${productionRef}.supabase.co`,
  }),
  /restricted to the approved Supabase Testing project/,
  "Cloudflare Preview must reject the Production project",
);
assert.throws(
  () => resolveBridgeHyperdriveConnectionString({
    ...hyperdriveTesting,
    BRIDGE_DATABASE_TARGET: "production",
  }),
  /requires BRIDGE_DATABASE_TARGET=testing/,
  "Cloudflare Preview must fail closed for a Production target",
);

console.log("PASS: Cloudflare Hyperdrive binding accepts Testing and rejects Production.");

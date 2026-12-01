import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveBridgeDatabaseUrl } from "../src/lib/bridge/database-binding.ts";

const workerConfig = JSON.parse((await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8")).replace(/^\\s*\\/\\/.*$/gm, ""));
assert.equal(workerConfig.name, "crayons-bridge-preview");
assert.equal(workerConfig.main, "@tanstack/react-start/server-entry");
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
console.log("PASS: Vercel Preview database target guard remains fail-closed.");
console.log("PASS: Vercel Preview accepts only a Testing DB URL matching the configured project.");
console.log("NOTE: Cloudflare runtime currently has no implemented binding guard; Cloudflare DB integration remains blocked until adapter work is completed.");

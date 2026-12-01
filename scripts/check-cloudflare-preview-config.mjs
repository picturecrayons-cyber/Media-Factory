import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveBridgeDatabaseUrl } from "../src/lib/bridge/database-binding.ts";

const workerConfig = JSON.parse((await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8")).replace(/^\s*\/\/.*$/gm, ""));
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

assert.throws(
  () => resolveBridgeDatabaseUrl({ CF_PAGES: undefined, BRIDGE_DATABASE_TARGET: "production", DATABASE_URL: productionDb, SUPABASE_URL: stagingUrl }),
  /Production database fallback is forbidden/,
  "Production target must be rejected even when a staging API URL is supplied",
);
assert.throws(
  () => resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", DATABASE_URL: productionDb, SUPABASE_URL: stagingUrl }),
  /BRIDGE_DATABASE_TARGET must explicitly equal staging/,
  "Existing Vercel Preview guard must remain fail-closed",
);
assert.equal(
  resolveBridgeDatabaseUrl({ BRIDGE_DATABASE_TARGET: "staging", DATABASE_URL: directStagingDb, SUPABASE_URL: stagingUrl }),
  directStagingDb,
  "explicit Testing DB URL should be accepted by the current environment resolver",
);
assert.throws(
  () => resolveBridgeDatabaseUrl({ BRIDGE_DATABASE_TARGET: "staging", DATABASE_URL: productionDb, SUPABASE_URL: stagingUrl }),
  /does not match the configured STAGING Supabase project/,
  "Production DB URL must not be accepted as the Testing DB",
);

console.log("PASS: dedicated workers.dev Worker config has no custom domain/route.");
console.log("PASS: production DB URL is rejected when a staging Supabase reference is configured.");
console.log("PASS: production remains outside the Cloudflare Preview target.");

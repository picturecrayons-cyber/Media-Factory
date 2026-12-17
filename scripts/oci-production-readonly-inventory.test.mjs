import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Production OCI inventory authenticates and inventories only the Primary bucket", async () => {
  const source = await readFile(new URL("./oci-production-readonly-inventory.mjs", import.meta.url), "utf8");
  assert.match(source, /required\("OCI_TENANCY_OCID"\)/);
  assert.match(source, /required\("OCI_BUCKET_NAME"\)/);
  assert.match(source, /const primaryInventory = await inventoryBucket\(bucket\)/);
  assert.match(source, /primary: primaryInventory/);
  assert.match(source, /complete: primaryInventory\.complete/);
  assert.doesNotMatch(source, /OCI_RECOVERY_BUCKET_NAME|recoveryBucket|recoveryInventory/);
  assert.match(source, /objectWrites: 0/);
  assert.match(source, /databaseWrites: 0/);
});

test("HLS package readiness requires Primary read-back only; Recovery is optional", async () => {
  const dit = await readFile(new URL("../src/lib/bridge/dit-agent.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../supabase/migrations/20261218120000_bridge_hls_primary_only_playback.sql", import.meta.url), "utf8");
  const start = dit.indexOf("export const requestHlsPackageResourceUpload");
  const end = dit.indexOf("export const revokeHlsPackage", start);
  assert.ok(start >= 0 && end > start);
  const hlsActions = dit.slice(start, end);
  assert.match(hlsActions, /OCI Primary bucket is required for HLS package uploads/);
  assert.match(hlsActions, /verifyObjectSha256\(resource\.primary_object_key/);
  assert.match(hlsActions, /recovery_bucket = null/);
  assert.match(hlsActions, /Every HLS manifest and segment must be verified in OCI Primary before finalization/);
  assert.doesNotMatch(hlsActions, /ociRecoveryBucket\(\)|sealVerifiedObject|recoveryBucket/);
  assert.match(migration, /verified OCI Primary object read-back evidence/);
  assert.match(migration, /verified OCI Primary evidence/);
  assert.match(migration, /Optional HLS Recovery evidence/);
});

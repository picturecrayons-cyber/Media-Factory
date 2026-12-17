import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Production OCI inventory requires a separate Recovery bucket and inventories both vaults", async () => {
  const source = await readFile(new URL("./oci-production-readonly-inventory.mjs", import.meta.url), "utf8");
  assert.match(source, /required\("OCI_RECOVERY_BUCKET_NAME"\)/);
  assert.match(source, /if \(recoveryBucket === bucket\)/);
  assert.match(source, /const primaryInventory = await inventoryBucket\(bucket\)/);
  assert.match(source, /const recoveryInventory = await inventoryBucket\(recoveryBucket\)/);
  assert.match(source, /primary: primaryInventory/);
  assert.match(source, /recovery: recoveryInventory/);
  assert.match(source, /complete: primaryInventory\.complete && recoveryInventory\.complete/);
  assert.match(source, /objectWrites: 0/);
  assert.match(source, /databaseWrites: 0/);
});

test("Production OCI inventory script fails closed when Recovery bucket is absent", async () => {
  const source = await readFile(new URL("./oci-production-readonly-inventory.mjs", import.meta.url), "utf8");
  assert.ok(source.indexOf('required("OCI_RECOVERY_BUCKET_NAME")') < source.indexOf("inventoryBucket(bucket)"));
});

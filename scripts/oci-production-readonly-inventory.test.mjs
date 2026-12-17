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
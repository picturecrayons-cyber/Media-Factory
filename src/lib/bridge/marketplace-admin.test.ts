import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("Founder buyer prospect verification is permission-gated and evidence-noted", () => {
  const source = readFileSync(new URL("./marketplace-admin.ts", import.meta.url), "utf8");
  assert.match(source, /assertPermission\(actor, "marketplace\.read"\)/);
  assert.match(source, /assertPermission\(actor, "marketplace\.manage"\)/);
  assert.match(source, /actor\.internalRole !== "super_admin"/);
  assert.match(source, /A public source or contact reference is required before verification/);
  assert.match(source, /must be VERIFIED before becoming ACTIVE/);
  assert.match(source, /await writeAudit\([\s\S]*?\}, tx\)/);
});

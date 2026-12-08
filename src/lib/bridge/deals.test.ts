import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("Founder deal management is permission-gated and cannot manually mark a deal paid or licensed", () => {
  const source = readFileSync(new URL("./deals.ts", import.meta.url), "utf8");
  assert.match(source, /assertPermission\(actor, "deals\.read"\)/);
  assert.match(source, /assertPermission\(actor, "deals\.manage"\)/);
  assert.match(source, /actor\.internalRole !== "super_admin"/);
  assert.match(source, /PAYMENT_PENDING/);
  assert.doesNotMatch(source, /"PAID"\s*\|\s*"LICENSE_ACTIVE"/);
  assert.match(source, /A pending payment order is required/);
  assert.match(source, /await writeAudit\([\s\S]*?\}, tx\)/);
});

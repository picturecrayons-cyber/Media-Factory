import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("Founder role management is authenticated, permission-gated and preserves account type", () => {
  const source = readFileSync(new URL("./profiles.ts", import.meta.url), "utf8");
  const start = source.indexOf("export const updateInternalRole");
  const end = source.indexOf("export const inviteInternalRole", start);
  const action = source.slice(start, end);
  assert.match(action, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(action, /assertPermission\(actor, "users\.manage"\)/);
  assert.match(action, /actor\.internalRole !== "super_admin"/);
  assert.match(action, /set internal_role=\$\{data\.internalRole\}, updated_at=now\(\)/);
  assert.doesNotMatch(action, /set account_type|organization_id\s*=/);
  assert.match(action, /Cannot remove the last verified Global Super Admin/);
  assert.match(action, /await writeAudit\([\s\S]*?\}, tx\)/);
});

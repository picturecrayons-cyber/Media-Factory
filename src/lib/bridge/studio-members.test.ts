import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("Founder Studio roster is global-read and membership mutations are Super Admin-only", () => {
  const source = readFileSync(new URL("./studio-members.ts", import.meta.url), "utf8");
  assert.match(source, /actor\.internalRole === "super_admin"/);
  assert.match(source, /assertPermission\(actor, "studios\.read"\)/);
  assert.match(source, /assertPermission\(actor, "studios\.manage"\)/);
  assert.match(source, /actor\.internalRole !== "super_admin"/);
});

test("Studio membership updates protect the last active owner and write an audit record transactionally", () => {
  const source = readFileSync(new URL("./studio-members.ts", import.meta.url), "utf8");
  assert.match(source, /Cannot suspend or demote the last active Studio owner/);
  assert.match(source, /await writeAudit\([\s\S]*?\}, tx\)/);
  assert.match(source, /db\.transaction\(async \(tx\)/);
});

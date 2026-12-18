import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
const workstations = readFileSync(new URL("../src/routes/admin/workstations.tsx", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/routes/workspace.tsx", import.meta.url), "utf8");

test("Super Admin quick access contains compact, canonical actions", () => {
  for (const path of ["/workspace", "/cms?tab=ingest", "/cms?tab=licensing", "/cms?tab=publishing", "/internal", "/admin/workstations", "/admin-cms", "/admin/enquiries", "/admin/services"]) {
    assert.ok(admin.includes(path), "missing quick access route: " + path);
  }
  assert.ok(admin.includes("Quick access"));
  assert.ok(!admin.includes(">Commands<"));
});

test("review workstation checks Admin and Super Admin role before showing broad queues", () => {
  assert.ok(workstations.includes('actor.internalRole === "admin" || actor.internalRole === "super_admin"'));
  assert.ok(workstations.includes('hasPermission(actor, "title.qc_review")'));
  assert.ok(workstations.includes('hasPermission(actor, "title.rights_review")'));
});

test("only staff with the workstation access predicate receive its entry link", () => {
  assert.ok(workspace.includes("canAccessAdminWorkstations(actor)"));
  assert.ok(workspace.includes('to="/admin/workstations"'));
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Super Admin snapshot is authenticated, verified, permission-gated and read-only", () => {
  const source = read("./admin-control-centre.ts");
  assert.match(source, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(source, /requireVerifiedActor\(context\.userId\)/);
  assert.match(source, /actor\.internalRole !== "super_admin"/);
  assert.match(source, /assertPermission\(actor, "audit\.read"\)/);
  assert.doesNotMatch(source, /\b(insert into|update\s+bridge_|delete from)\b/i);
});

test("Super Admin session resolves organization membership without inferring it from display names", () => {
  const session = read("./session.ts");
  assert.match(session, /actor\.internalRole !== "super_admin"/);
  assert.match(session, /join bridge_organization_memberships m/);
  assert.match(session, /m\.status = 'active'/);
  assert.match(session, /bp\.organization_id is not null/);
});

test("Super Admin overview links existing workspaces and does not authorize Loop publication", () => {
  const route = read("../../routes/admin.tsx");
  for (const path of ["/admin/workstations", "/internal", "/workspace", "/cms", "/admin-cms", "/dashboard", "/account", "/deliveries"]) {
    assert.ok(route.includes(path), `missing workspace link: ${path}`);
  }
  assert.doesNotMatch(route, /authorizeLoopPublication/);
  assert.match(route, /RequireBridge allow="super_admin"/);
});

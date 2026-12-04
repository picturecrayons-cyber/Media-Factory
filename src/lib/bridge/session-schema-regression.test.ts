import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("workspace profile query does not require organization tables or organization_id", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  const profileQuery = source.match(/const rows = await sql<BridgeProfileRow>`([\s\S]*?)`;/)?.[1];
  assert.ok(profileQuery, "base profile query should exist");
  assert.match(profileQuery, /from bridge_profiles bp/);
  assert.doesNotMatch(profileQuery, /bridge_organization_memberships|bridge_organizations|bp\.organization_id/);
});

test("studio organization lookup is optional and fails closed when schema is missing", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /if \(actor\.accountType !== "studio" \|\| !actor\.emailVerified\) return actor/);
  assert.match(source, /catch \(error\) \{\s*if \(!isMissingOrganizationSchemaError\(error\)\) throw error/);
  assert.match(source, /actor\.organizationId = null/);
  assert.match(source, /workspaceFailureCode/);
  assert.doesNotMatch(source, /organization_name.*(?:fallback|organization_id)/i);
});


test("explicit Super Admin role is not downgraded by a Studio account classification", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /isValidInternalRoleAssignment\(r\.account_type as AccountType, internalRole\)/);
  assert.match(source, /internalRole = null/);
  assert.match(source, /workspaceHome\(actor\)/);
  const rbac = readFileSync(new URL("./rbac.ts", import.meta.url), "utf8");
  assert.match(rbac, /Internal roles are explicit authorization grants and are independent of the/);
  assert.match(rbac, /Object\.prototype\.hasOwnProperty\.call\(INTERNAL_PERMISSIONS, internalRole\)/);
  assert.doesNotMatch(source, /update bridge_profiles|delete from bridge_profiles/i);
});
test("cross-app identity resolution requires an explicit identity link and never matches by email", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  const resolver = source.match(/export async function resolveBridgeUserId[\\s\\S]*?\\n}\\n/)?.[0];
  assert.ok(resolver, "identity resolver should exist");
  assert.match(resolver, /from bridge_profiles where user_id/);
  assert.match(resolver, /from bridge_loop_identity_links/);
  assert.match(resolver, /where auth_user_id = \\$\\{authUserId\\}::uuid/);
  assert.match(resolver, /return authUserId/);
  assert.doesNotMatch(resolver, /auth\\.users|email_confirmed_at|lower\\(au\\.email\\)/);
});

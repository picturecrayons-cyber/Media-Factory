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


test("conflicting Super Admin assignment is reduced to account-only permissions without a database write", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /isValidInternalRoleAssignment\(r\.account_type as AccountType, internalRole\)/);
  assert.match(source, /invalid Super Admin\/account-type combination; applying account-only permissions/);
  assert.match(source, /internalRole = null/);
  assert.doesNotMatch(source, /update bridge_profiles|delete from bridge_profiles/i);
});


test("Studio Super Admin session keeps the global internal grant independent of Studio membership", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  const rbac = readFileSync(new URL("./rbac.ts", import.meta.url), "utf8");
  assert.match(rbac, /internalRole !== "super_admin" \|\| accountType === "independent_creator" \|\| accountType === "studio"/);
  assert.match(source, /let internalRole = \(r\.internal_role as InternalRole \| null\) \?\? null/);
  assert.match(source, /isValidInternalRoleAssignment\(r\.account_type as AccountType, internalRole\)/);
  assert.match(source, /const actor = mapRow\(rows\[0\]\)/);
  assert.match(source, /if \(actor\.accountType !== "studio" \|\| !actor\.emailVerified\) return actor/);
  assert.match(source, /actor\.organizationId = memberships\[0\]\?\.organization_id \?\? null/);
  assert.match(source, /if \(!canAccessDashboard\(actor\)\) throw new Error\("Super admin access required"\)/);
  assert.doesNotMatch(source, /actor\.internalRole = null/);
});

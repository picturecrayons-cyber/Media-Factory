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


test("Studio identity resolves only one explicit active membership and never joins by organization name", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /from bridge_organization_memberships m[\s\S]*?where m\.user_id = \$\{userId\}[\s\S]*?m\.status = 'active'/);
  assert.match(source, /bp\.organization_id is null or bp\.organization_id = m\.organization_id/);
  assert.match(source, /memberships\.length === 1 \? memberships\[0\] : null/);
  assert.match(source, /ambiguous active Studio memberships; organization scope withheld/);
  assert.doesNotMatch(source, /organization_name\s*=|lower\(.*organization_name/i);
});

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
  assert.match(source, /if \(rows\[0\]\.internal_role !== null \|\| !shouldResolveStudioOrganizationScope\(actor\)\) return actor/);
  assert.match(source, /catch \(error\) \{\s*if \(!isMissingOrganizationSchemaError\(error\)\) throw error/);
  assert.match(source, /actor\.organizationId = null/);
  assert.match(source, /workspaceFailureCode/);
  assert.doesNotMatch(source, /organization_name.*(?:fallback|organization_id)/i);
});


test("unknown internal roles fail closed without a database write", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /isValidInternalRoleAssignment\(r\.account_type as AccountType, internalRole\)/);
  assert.match(source, /invalid internal role assignment; applying account-only permissions/);
  assert.match(source, /internalRole = null/);
  assert.match(source, /organizationName: r\.internal_role \? null : r\.organization_name/);
  assert.doesNotMatch(source, /update bridge_profiles|delete from bridge_profiles/i);
});


test("global staff actors never resolve or inherit Studio organization scope", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /shouldResolveStudioOrganizationScope/);
  assert.match(source, /if \(rows\[0\]\.internal_role !== null \|\| !shouldResolveStudioOrganizationScope\(actor\)\) return actor/);
  assert.match(source, /organizationName: r.internal_role \? null : r\.organization_name/);
});

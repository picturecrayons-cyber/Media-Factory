import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isValidInternalRoleAssignment, permissionsFor } from "./rbac.ts";

test("workspace profile query does not require organization tables or organization_id", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  const profileQuery = source.match(/const rows = await sql<BridgeProfileRow>`([\s\S]*?)`;/)?.[1];
  assert.ok(profileQuery, "base profile query should exist");
  assert.match(profileQuery, /from bridge_profiles bp/);
  assert.doesNotMatch(profileQuery, /bridge_organization_memberships|bridge_organizations|bp\.organization_id/);
});

test("Studio organization lookup is optional and missing schema grants no organization scope", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /if \(actor\.accountType !== "studio" \|\| !actor\.emailVerified\) return actor/);
  assert.match(source, /catch \(error\) \{\s*if \(!isMissingOrganizationSchemaError\(error\)\) throw error/);
  assert.match(source, /actor\.organizationId = null/);
  assert.match(source, /workspaceFailureCode/);
  assert.doesNotMatch(source, /organization_name.*(?:fallback|organization_id)/i);
});

test("internal Super Admin role remains independent of Creator, Studio, Buyer, and Investor account type", () => {
  for (const accountType of ["independent_creator", "studio", "buyer", "investor"] as const) {
    assert.equal(isValidInternalRoleAssignment(accountType, "super_admin"), true);
    const permissions = permissionsFor({
      userId: "verified-test-user",
      emailVerified: true,
      accountType,
      internalRole: "super_admin",
    });
    assert.ok(permissions.has("users.invite_internal"));
    assert.ok(permissions.has("title.read_catalog"));
  }
});

test("internal staff permissions do not silently inherit Creator account permissions", () => {
  const permissions = permissionsFor({
    userId: "verified-test-user",
    emailVerified: true,
    accountType: "independent_creator",
    internalRole: "viewer",
  });
  assert.ok(permissions.has("title.read_catalog"));
  assert.ok(!permissions.has("title.create"));
});

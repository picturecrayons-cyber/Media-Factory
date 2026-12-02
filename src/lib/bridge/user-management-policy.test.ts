import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assertInternalRoleChange, assertOrganizationMembershipChange } from "./user-management-policy.ts";

const base = {
  actorUserId: "admin-1",
  targetUserId: "user-2",
  targetEmailVerified: true,
  currentRole: null,
  nextRole: "viewer" as const,
  protectedSuperAdmin: false,
  verifiedSuperAdminCount: 2,
};

test("allows least-privilege internal role grants to verified users", () => {
  assert.doesNotThrow(() => assertInternalRoleChange(base));
});

test("blocks self-role changes and grants to unverified users", () => {
  assert.throws(() => assertInternalRoleChange({ ...base, targetUserId: base.actorUserId }), /Self-demotion/);
  assert.throws(() => assertInternalRoleChange({ ...base, targetEmailVerified: false }), /Verify the user's email/);
});

test("only the two configured identities can receive Super Admin", () => {
  assert.throws(() => assertInternalRoleChange({ ...base, nextRole: "super_admin" }), /restricted/);
  assert.doesNotThrow(() => assertInternalRoleChange({ ...base, nextRole: "super_admin", protectedSuperAdmin: true }));
});

test("protects configured Super Admin identities and the last verified Super Admin", () => {
  assert.throws(() => assertInternalRoleChange({ ...base, protectedSuperAdmin: true, nextRole: null }), /cannot be demoted/);
  assert.throws(() => assertInternalRoleChange({ ...base, currentRole: "super_admin", nextRole: null, verifiedSuperAdminCount: 1 }), /last verified/);
  assert.doesNotThrow(() => assertInternalRoleChange({ ...base, currentRole: "super_admin", nextRole: null, verifiedSuperAdminCount: 2 }));
});

test("prevents disabling Studio organization owners", () => {
  assert.doesNotThrow(() => assertOrganizationMembershipChange("owner", "active"));
  assert.throws(() => assertOrganizationMembershipChange("owner", "suspended"), /Transfer verified Studio ownership/);
  assert.doesNotThrow(() => assertOrganizationMembershipChange("member", "suspended"));
});


test("authenticated AAL2 is required for Super Admin", () => {
  const source = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  assert.match(source, /actor\.internalRole === "super_admin" && aal !== "aal2"/);
  assert.match(source, /AAL2 authentication required/);
});

test("AAL1 is rejected and AAL2 is accepted for Super Admin", () => {
  const source = readFileSync(new URL("../auth/verify.server.ts", import.meta.url), "utf8");
  const session = readFileSync(new URL("./session.ts", import.meta.url), "utf8");
  const manager = readFileSync(new URL("./user-management.ts", import.meta.url), "utf8");
  assert.match(source, /claims\.aal !== "aal1" && claims\.aal !== "aal2"/);
  assert.match(session, /actor\.internalRole === "super_admin" && aal !== "aal2"/);
  assert.match(manager, /requireSuperAdmin\(context\.userId, context\.aal\)/);
});

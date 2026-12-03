import assert from "node:assert/strict";
import test from "node:test";
import { assertFounderSuperAdminClaim, assertInternalRoleChange, assertOrganizationMembershipChange } from "./user-management-policy.ts";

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


test("founder Super Admin self-claim requires exact verified Studio identity and AAL2", () => {
  const eligible = {
    founderIdentity: true,
    accountType: "studio",
    emailVerified: true,
    currentRole: null,
    aal2Verified: true,
  };
  assert.doesNotThrow(() => assertFounderSuperAdminClaim(eligible));
  assert.throws(() => assertFounderSuperAdminClaim({ ...eligible, aal2Verified: false }), /MFA_REQUIRED/);
  assert.throws(() => assertFounderSuperAdminClaim({ ...eligible, founderIdentity: false }), /exact verified Studio identity/);
  assert.throws(() => assertFounderSuperAdminClaim({ ...eligible, accountType: "independent_creator" }), /exact verified Studio identity/);
  assert.throws(() => assertFounderSuperAdminClaim({ ...eligible, emailVerified: false }), /exact verified Studio identity/);
  assert.throws(() => assertFounderSuperAdminClaim({ ...eligible, currentRole: "admin" }), /conflicting internal role/);
  assert.doesNotThrow(() => assertFounderSuperAdminClaim({ ...eligible, currentRole: "super_admin" }));
});

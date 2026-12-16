import assert from "node:assert/strict";
import test from "node:test";
import {
  assertCanInviteStudioRole,
  assertEligibleStudioInvitee,
  normalizeStudioInviteEmail,
} from "./studio-invitations-policy.ts";

const eligible = {
  user_id: "studio-invitee-0001",
  account_type: "studio",
  internal_role: null,
  email_verified: true,
  organization_id: null,
};

test("Studio owner can invite all supported organization roles", () => {
  for (const role of ["admin", "member", "producer", "dit"] as const) {
    assert.doesNotThrow(() => assertCanInviteStudioRole("owner", role));
  }
});

test("Studio admin can invite non-admin roles but cannot grant Admin", () => {
  for (const role of ["member", "producer", "dit"] as const) {
    assert.doesNotThrow(() => assertCanInviteStudioRole("admin", role));
  }
  assert.throws(() => assertCanInviteStudioRole("admin", "admin"), /Only the Studio owner/);
});

test("non-manager roles cannot create invitations", () => {
  for (const role of ["producer", "dit", "member", "viewer", "super_admin"]) {
    assert.throws(() => assertCanInviteStudioRole(role, "member"), /owner\/admin/);
  }
});

test("only a verified account without an organization or internal role is eligible", () => {
  assert.doesNotThrow(() => assertEligibleStudioInvitee(eligible, "studio-owner-0001"));
  assert.throws(() => assertEligibleStudioInvitee(undefined, "studio-owner-0001"), /not eligible/);
  assert.throws(() => assertEligibleStudioInvitee({ ...eligible, email_verified: false }, "studio-owner-0001"), /not eligible/);
  assert.throws(() => assertEligibleStudioInvitee({ ...eligible, internal_role: "legal_reviewer" }, "studio-owner-0001"), /not eligible/);
  assert.throws(() => assertEligibleStudioInvitee({ ...eligible, organization_id: "22222222-2222-4222-8222-222222222222" }, "studio-owner-0001"), /not eligible/);
  assert.throws(() => assertEligibleStudioInvitee({ ...eligible, user_id: "studio-owner-0001" }, "studio-owner-0001"), /not eligible/);
});

test("email normalization is deterministic for case and surrounding whitespace", () => {
  assert.equal(normalizeStudioInviteEmail("  Person@Example.com  "), "person@example.com");
});

test("Independent Creator identity cannot be converted into a Studio membership", () => {
  assert.throws(() => assertEligibleStudioInvitee({ ...eligible, account_type: "independent_creator" }, "studio-owner-0001"), /not eligible/);
});

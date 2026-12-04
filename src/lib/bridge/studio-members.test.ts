import assert from "node:assert/strict";
import test from "node:test";
import { studioMemberChangeBlockReason } from "./studio-members-policy.ts";

const base = {
  managerRole: "owner",
  targetRole: "member",
  actorUserId: "owner-user",
  targetUserId: "staff-user",
  targetStatus: "active",
  nextRole: "producer",
  nextStatus: "active",
};

test("Studio owner can change non-owner member role and status", () => {
  assert.equal(studioMemberChangeBlockReason(base), null);
});

test("Studio admin can manage producer, DIT and member roles but cannot assign admin", () => {
  assert.equal(studioMemberChangeBlockReason({ ...base, managerRole: "admin", nextRole: "dit" }), null);
  assert.match(studioMemberChangeBlockReason({ ...base, managerRole: "admin", nextRole: "admin" }) ?? "", /Only the Studio owner can assign the admin role/);
});

test("Studio admin cannot manage another admin", () => {
  assert.match(studioMemberChangeBlockReason({ ...base, managerRole: "admin", targetRole: "admin" }) ?? "", /Only the Studio owner can manage another admin/);
});

test("No Studio member can alter the owner membership", () => {
  assert.match(studioMemberChangeBlockReason({ ...base, targetRole: "owner" }) ?? "", /owner membership cannot be changed/);
});

test("A member cannot suspend or remove their own membership", () => {
  assert.match(studioMemberChangeBlockReason({ ...base, actorUserId: "staff-user", nextStatus: "suspended" }) ?? "", /cannot suspend or remove your own membership/);
  assert.equal(studioMemberChangeBlockReason({ ...base, actorUserId: "staff-user", nextStatus: "active" }), null);
});

test("Removed membership cannot be reactivated through the management endpoint", () => {
  assert.match(studioMemberChangeBlockReason({ ...base, targetStatus: "removed", nextStatus: "active" }) ?? "", /Removed memberships cannot be reactivated/);
});

test("Non-manager roles cannot change Studio membership", () => {
  assert.match(studioMemberChangeBlockReason({ ...base, managerRole: "producer" }) ?? "", /owner or admin membership required/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { hasDitMembershipRole } from "./rbac.ts";

test("only the explicit active Studio DIT membership role is eligible for DIT operations", () => {
  assert.equal(hasDitMembershipRole("dit"), true);
});

test("owner, admin, producer, creator, viewer and reviewer memberships cannot enter Studio DIT operations", () => {
  for (const role of [
    "owner",
    "admin",
    "producer",
    "creator",
    "viewer",
    "qc_reviewer",
    "legal_reviewer",
    "finance",
    "DIT",
    "dit ",
    "",
  ]) {
    assert.equal(hasDitMembershipRole(role), false, `unexpected DIT access for membership role: ${role}`);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { needsSuperAdminAttention, SUPER_ADMIN_ACTION_GUIDANCE } from "./dashboard-queue.ts";

test("counts draft and active preparation states as pending work", () => {
  for (const status of ["DRAFT", "UPLOADING", "PREPARING"]) {
    assert.equal(needsSuperAdminAttention(status), true);
    assert.ok(SUPER_ADMIN_ACTION_GUIDANCE[status]);
  }
});

test("counts QC, rights and licensing review states as pending decisions", () => {
  for (const status of ["QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY"]) {
    assert.equal(needsSuperAdminAttention(status), true);
    assert.ok(SUPER_ADMIN_ACTION_GUIDANCE[status]);
  }
});

test("does not count live/completed or commercial states as operational blockers", () => {
  for (const status of ["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED", "ARCHIVED"]) {
    assert.equal(needsSuperAdminAttention(status), false);
  }
});

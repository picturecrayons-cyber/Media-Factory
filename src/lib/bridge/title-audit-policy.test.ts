import assert from "node:assert/strict";
import test from "node:test";
import { assertSuperAdminAuditAccess } from "./title-audit-policy.ts";

test("allows the global Super Admin role to read the internal test audit", () => {
  assert.doesNotThrow(() => assertSuperAdminAuditAccess("super_admin"));
});

test("denies every other internal role and accounts without an internal role", () => {
  for (const role of [
    null,
    undefined,
    "admin",
    "legal_reviewer",
    "qc_reviewer",
    "finance",
    "viewer",
    "studio",
    "buyer",
    "investor",
    "creator",
  ]) {
    assert.throws(() => assertSuperAdminAuditAccess(role));
  }
});

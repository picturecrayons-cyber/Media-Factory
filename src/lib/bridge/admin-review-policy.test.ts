import assert from "node:assert/strict";
import test from "node:test";
import { assertAdminReviewDecision } from "./admin-review-policy.ts";

test("only Super Admin can accept owner intake", () => {
  assert.doesNotThrow(() => assertAdminReviewDecision("super_admin", "ACCEPT"));
  for (const role of ["admin", "qc_reviewer", "legal_reviewer", "finance", "viewer", null] as const) {
    assert.throws(() => assertAdminReviewDecision(role, "ACCEPT"), /designated reviewer role/);
  }
});

test("only QC Reviewer can pass or fail QC", () => {
  for (const decision of ["PASS", "FAIL"] as const) {
    assert.doesNotThrow(() => assertAdminReviewDecision("qc_reviewer", decision));
    for (const role of ["admin", "super_admin", "legal_reviewer", "finance", "viewer", null] as const) {
      assert.throws(() => assertAdminReviewDecision(role, decision), /designated reviewer role/);
    }
  }
});

test("only Legal Reviewer can approve or reject legal review", () => {
  for (const decision of ["APPROVE", "REJECT"] as const) {
    assert.doesNotThrow(() => assertAdminReviewDecision("legal_reviewer", decision));
    for (const role of ["admin", "super_admin", "qc_reviewer", "finance", "viewer", null] as const) {
      assert.throws(() => assertAdminReviewDecision(role, decision), /designated reviewer role/);
    }
  }
});

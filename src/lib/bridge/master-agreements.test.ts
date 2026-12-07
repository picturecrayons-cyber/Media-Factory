import assert from "node:assert/strict";
import test from "node:test";
import { assertIndependentAgreementReviewer } from "./master-agreements.ts";
import type { BridgeActor } from "./session.ts";

test("Master Agreement author cannot perform independent Legal review", () => {
  const author = { userId: "agreement-author" } as unknown as BridgeActor;
  assert.throws(
    () => assertIndependentAgreementReviewer({ created_by: "agreement-author" }, author),
    /agreement author cannot perform its independent Legal review/,
  );
});

test("a different reviewer can pass the independent Master Agreement author check", () => {
  const reviewer = { userId: "legal-reviewer" } as unknown as BridgeActor;
  assert.doesNotThrow(() => assertIndependentAgreementReviewer({ created_by: "agreement-author" }, reviewer));
});

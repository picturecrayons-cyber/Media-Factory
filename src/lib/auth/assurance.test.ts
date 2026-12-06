import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertAal2BearerToken, assertInternalAal2 } from "./assurance.ts";
import { requiresInternalMfa } from "./mfa-policy.ts";

function token(aal: "aal1" | "aal2"): string {
  const payload = Buffer.from(JSON.stringify({ aal })).toString("base64url");
  return `header.${payload}.signature`;
}

describe("role-based MFA policy", () => {
  it("requires MFA for every privileged internal role", () => {
    for (const role of ["admin", "qc_reviewer", "legal_reviewer", "finance", "super_admin"]) {
      assert.equal(requiresInternalMfa(role), true);
      assert.throws(() => assertInternalAal2({ internalRole: role }, token("aal1")), /MFA_REQUIRED/);
      assert.doesNotThrow(() => assertInternalAal2({ internalRole: role }, token("aal2")));
    }
  });

  it("does not require MFA for ordinary SaaS accounts or read-only Viewer", () => {
    for (const role of ["viewer", null, undefined]) {
      assert.equal(requiresInternalMfa(role), false);
      assert.doesNotThrow(() => assertInternalAal2({ internalRole: role }, undefined));
      assert.doesNotThrow(() => assertInternalAal2({ internalRole: role }, token("aal1")));
    }
  });

  it("keeps missing, malformed and non-AAL2 tokens fail-closed for privileged actions", () => {
    assert.throws(() => assertAal2BearerToken(), /MFA_REQUIRED/);
    assert.throws(() => assertAal2BearerToken("not-a-jwt"), /MFA_REQUIRED/);
    assert.throws(() => assertAal2BearerToken(token("aal1")), /MFA_REQUIRED/);
    assert.doesNotThrow(() => assertAal2BearerToken(token("aal2")));
  });
});

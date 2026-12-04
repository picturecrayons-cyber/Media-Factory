import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertAal2BearerToken, assertInternalAal2 } from "./assurance.ts";

function token(aal: "aal1" | "aal2"): string {
  const payload = Buffer.from(JSON.stringify({ aal })).toString("base64url");
  return `header.${payload}.signature`;
}

describe("internal AAL2 server authorization", () => {
  it("requires AAL2 for Super Admin server actions", () => {
    assert.throws(
      () => assertInternalAal2({ internalRole: "super_admin" }, token("aal1")),
      /MFA_REQUIRED/,
    );
    assert.doesNotThrow(() => assertInternalAal2({ internalRole: "super_admin" }, token("aal2")));
  });

  it("does not force delegated staff or external accounts into Super Admin AAL2", () => {
    for (const internalRole of ["viewer", "admin", "qc_reviewer", "legal_reviewer", "finance", null, undefined]) {
      assert.doesNotThrow(() => assertInternalAal2({ internalRole }, undefined));
      assert.doesNotThrow(() => assertInternalAal2({ internalRole }, token("aal1")));
    }
  });

  it("does not add an MFA dependency to ordinary account-owner workflows", () => {
    for (const internalRole of [null, undefined]) {
      assert.doesNotThrow(() => assertInternalAal2({ internalRole }, undefined));
    }
  });

  it("rejects missing, malformed and non-AAL2 bearer claims", () => {
    assert.throws(() => assertAal2BearerToken(), /MFA_REQUIRED/);
    assert.throws(() => assertAal2BearerToken("not-a-jwt"), /MFA_REQUIRED/);
    assert.throws(() => assertAal2BearerToken(token("aal1")), /MFA_REQUIRED/);
    assert.doesNotThrow(() => assertAal2BearerToken(token("aal2")));
  });
});

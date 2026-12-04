import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertAal2BearerToken, assertInternalAal2 } from "./assurance.ts";

function token(aal: "aal1" | "aal2"): string {
  const payload = Buffer.from(JSON.stringify({ aal })).toString("base64url");
  return `header.${payload}.signature`;
}

describe("internal AAL2 server authorization", () => {
  it("requires AAL2 for every internal role on direct server-function calls", () => {
    const roles = [
      "viewer",
      "admin",
      "super_admin",
      "qc_reviewer",
      "legal_reviewer",
      "finance",
    ];
    for (const internalRole of roles) {
      assert.throws(
        () => assertInternalAal2({ internalRole }, token("aal1")),
        /MFA_REQUIRED/,
        `${internalRole} must not use internal server functions at AAL1`,
      );
      assert.doesNotThrow(() => assertInternalAal2({ internalRole }, token("aal2")));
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

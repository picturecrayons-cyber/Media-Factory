import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { downloadDecision } from "./delivery-policy.ts";

describe("master download denial", () => {
  it("never lets a buyer entitlement download a master", () => {
    const decision = downloadDecision({
      kind: "master",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "buyer",
      hasLicenseEntitlement: true,
    });
    assert.equal(decision.allow, false);
    assert.match(decision.reason, /does not authorize a master/);
  });

  it("never lets a buyer entitlement download a technical package", () => {
    const decision = downloadDecision({
      kind: "technical",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "buyer",
      hasLicenseEntitlement: true,
    });
    assert.equal(decision.allow, false);
    assert.match(decision.reason, /does not authorize technical package downloads/);
  });

  it("lets internal reviewers with buyer accounts download a master", () => {
    assert.equal(downloadDecision({ kind: "master", actorIsOwner: false, actorIsInternal: true, accountType: "buyer", hasLicenseEntitlement: false }).allow, true);
  });

  it("lets the owner download a master and a buyer download only a screener", () => {
    assert.equal(downloadDecision({
      kind: "master",
      actorIsOwner: true,
      actorIsInternal: false,
      accountType: "studio",
      hasLicenseEntitlement: false,
    }).allow, true);
    assert.equal(downloadDecision({
      kind: "screener",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "buyer",
      hasLicenseEntitlement: true,
    }).allow, true);
    assert.equal(downloadDecision({
      kind: "screener",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "buyer",
      hasLicenseEntitlement: false,
    }).allow, false);
  });
});

describe("title artwork visibility", () => {
  for (const kind of ["poster", "poster_vertical", "poster_horizontal", "thumbnail"]) {
    it(`allows a title-authorized Studio member to preview ${kind}`, () => {
      const decision = downloadDecision({
        kind,
        actorIsOwner: false,
        actorIsInternal: false,
        accountType: "studio",
        hasLicenseEntitlement: false,
      });
      assert.equal(decision.allow, true);
    });
  }

  it("does not extend artwork access to unentitled screeners", () => {
    const decision = downloadDecision({
      kind: "screener",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "studio",
      hasLicenseEntitlement: false,
    });
    assert.equal(decision.allow, false);
  });
});

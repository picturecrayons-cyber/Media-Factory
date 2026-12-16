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

  it("lets the owner download a master and denies buyers access to an unwatermarked screener", () => {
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
    }).allow, false);
    assert.match(downloadDecision({
      kind: "screener",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "buyer",
      hasLicenseEntitlement: true,
    }).reason, /watermarked copy/);
  });
});

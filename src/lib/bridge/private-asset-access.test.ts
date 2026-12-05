import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canOperateOnTitle, canReadTitle, type Actor } from "./rbac";
import { downloadDecision } from "./delivery-policy";

const studioTitle = {
  ownerUserId: "studio-owner-1",
  ownerAccountType: "studio" as const,
  ownerOrganizationId: "org-1",
  status: "PREPARING" as const,
};

function studioActor(userId: string, organizationId: string | null): Actor {
  return {
    userId,
    emailVerified: true,
    accountType: "studio",
    internalRole: null,
    organizationId,
  };
}

describe("private asset access scope", () => {
  it("allows an active member resolved into the title's Studio organization", () => {
    const actor = studioActor("studio-member-1", "org-1");
    assert.equal(canReadTitle(actor, studioTitle), true);
    assert.equal(canOperateOnTitle(actor, studioTitle, "asset.sign_download", "asset.sign_download"), true);
  });

  it("allows an active Studio organization member who is not the individual title owner to pass the download owner gate", () => {
    const actor = studioActor("studio-member-1", "org-1");
    const actorIsOwner = canOperateOnTitle(actor, studioTitle, "asset.sign_download", "asset.sign_download");
    assert.equal(actorIsOwner, true);
    assert.equal(downloadDecision({
      kind: "master",
      actorIsOwner,
      actorIsInternal: false,
      accountType: actor.accountType,
      hasLicenseEntitlement: false,
    }).allow, true);
  });

  it("does not let a member of another Studio pass the download owner gate", () => {
    const actor = studioActor("studio-member-2", "org-2");
    const actorIsOwner = canOperateOnTitle(actor, studioTitle, "asset.sign_download", "asset.sign_download");
    assert.equal(actorIsOwner, false);
    assert.equal(downloadDecision({
      kind: "master",
      actorIsOwner,
      actorIsInternal: false,
      accountType: actor.accountType,
      hasLicenseEntitlement: false,
    }).allow, false);
  });

  it("denies another Studio even when the asset ID is known", () => {
    const actor = studioActor("studio-member-2", "org-2");
    assert.equal(canReadTitle(actor, studioTitle), false);
    assert.equal(canOperateOnTitle(actor, studioTitle, "asset.sign_download", "asset.sign_download"), false);
  });

  it("denies a Studio whose active membership was removed or suspended", () => {
    const actor = studioActor("studio-member-1", null);
    assert.equal(canReadTitle(actor, studioTitle), false);
    assert.equal(canOperateOnTitle(actor, studioTitle, "asset.sign_download", "asset.sign_download"), false);
  });

  it("denies a different Creator even when the title and asset identifiers are supplied", () => {
    const actor: Actor = {
      userId: "creator-2",
      emailVerified: true,
      accountType: "independent_creator",
      internalRole: null,
    };
    const creatorTitle = {
      ownerUserId: "creator-1",
      ownerAccountType: "independent_creator" as const,
      status: "PREPARING" as const,
    };
    assert.equal(canReadTitle(actor, creatorTitle), false);
    assert.equal(canOperateOnTitle(actor, creatorTitle, "asset.sign_download", "asset.sign_download"), false);
  });

  it("does not let a catalog or screener entitlement authorize a master", () => {
    assert.equal(downloadDecision({
      kind: "master",
      actorIsOwner: false,
      actorIsInternal: false,
      accountType: "buyer",
      hasLicenseEntitlement: true,
    }).allow, false);
  });
});

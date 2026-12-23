import assert from "node:assert/strict";
import test from "node:test";
import { buildPublishChecklist, type PublishGateState } from "./publish-gates.ts";

const base: PublishGateState = {
  hasMaster: true,
  hasPoster: true,
  metadataComplete: true,
  licenseStatus: null,
  validGrant: false,
  legalApproved: false,
  qcApproved: true,
  ottStatus: null,
  packagingStatus: null,
  curationStatus: null,
  deliveryStatus: null,
};

test("no licence proposal: agreement gate waits on Bridge, never the owner", () => {
  const item = buildPublishChecklist(base).find((i) => i.key === "agreement");
  assert.equal(item?.done, false);
  assert.equal(item?.actor, "bridge");
  assert.match(item?.label ?? "", /Bridge to send/);
  assert.match(item?.nextAction ?? "", /nothing for the owner to accept yet/);
});

test("pending proposal: agreement gate is the owner's action", () => {
  const item = buildPublishChecklist({ ...base, licenseStatus: "PENDING_OWNER_ACCEPTANCE" })
    .find((i) => i.key === "agreement");
  assert.equal(item?.done, false);
  assert.equal(item?.actor, "owner");
});

test("accepted licence: agreement gate done, rights gate points at legal approval", () => {
  const items = buildPublishChecklist({ ...base, licenseStatus: "OWNER_ACCEPTED" });
  assert.equal(items.find((i) => i.key === "agreement")?.done, true);
  const rights = items.find((i) => i.key === "rights");
  assert.equal(rights?.actor, "bridge");
  assert.match(rights?.nextAction ?? "", /ACCEPTED_AS_EVIDENCE/);
});

test("certification gates flip only on their exact certified statuses", () => {
  const items = buildPublishChecklist({
    ...base,
    ottStatus: "READY",
    packagingStatus: "HOLD",
    curationStatus: "APPROVED",
    deliveryStatus: "FAILED",
  });
  assert.equal(items.find((i) => i.key === "ott")?.done, true);
  assert.equal(items.find((i) => i.key === "packaging")?.done, false);
  assert.equal(items.find((i) => i.key === "curation")?.done, true);
  assert.equal(items.find((i) => i.key === "delivery")?.done, false);
});

test("owner checklist is need-to-know: no internal gate names or reviewer instructions", () => {
  const items = buildPublishChecklist(
    { ...base, licenseStatus: "OWNER_ACCEPTED" },
    "owner",
  );
  const text = items.map((i) => `${i.label} ${i.nextAction}`).join(" ");
  assert.doesNotMatch(text, /VALID|ACCEPTED_AS_EVIDENCE|certif|OTT|packaging|curation|Super Admin/i);
  assert.equal(items.find((i) => i.key === "bridge-review")?.actor, "bridge");
  assert.equal(items.find((i) => i.key === "agreement")?.done, true);
  // Internal view keeps the full gate detail for Super Admin.
  const internal = buildPublishChecklist({ ...base, licenseStatus: "OWNER_ACCEPTED" });
  assert.ok(internal.some((i) => i.key === "rights"));
  assert.ok(internal.some((i) => i.key === "delivery"));
});


test("owner request and licensing readiness never expose publish before live preflight", async () => {
  const { getLoopPublishDeskState } = await import("./publish-gates.ts");
  const pendingLegal = getLoopPublishDeskState({
    published: false,
    preflightChecked: false,
    preflightEligible: false,
    readinessReady: false,
  });
  assert.equal(pendingLegal.status, "BLOCKED");
  assert.equal(pendingLegal.canAuthorize, false);
  assert.equal(pendingLegal.actionLabel, "Check release gates");
  const licensingReadyWithoutLiveCheck = getLoopPublishDeskState({
    published: false,
    preflightChecked: false,
    preflightEligible: false,
    readinessReady: true,
  });
  assert.equal(licensingReadyWithoutLiveCheck.status, "READY — CHECK REQUIRED");
  assert.equal(licensingReadyWithoutLiveCheck.canAuthorize, false);

  const preflightBlocked = getLoopPublishDeskState({
    published: false,
    preflightChecked: true,
    preflightEligible: false,
    readinessReady: true,
  });
  assert.equal(preflightBlocked.status, "BLOCKED");
  assert.equal(preflightBlocked.canAuthorize, false);

  const preflightPassed = getLoopPublishDeskState({
    published: false,
    preflightChecked: true,
    preflightEligible: true,
    readinessReady: true,
  });
  assert.equal(preflightPassed.status, "READY TO PUBLISH");
  assert.equal(preflightPassed.canAuthorize, true);

  const alreadyPublished = getLoopPublishDeskState({
    published: true,
    preflightChecked: true,
    preflightEligible: true,
    readinessReady: true,
  });
  assert.equal(alreadyPublished.status, "PUBLISHED ON LOOP");
  assert.equal(alreadyPublished.canAuthorize, false);
});

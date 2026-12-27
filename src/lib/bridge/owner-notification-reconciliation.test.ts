import assert from "node:assert/strict";
import test from "node:test";
import {
  getOwnerAgreementNextStep,
  reconcileOwnerNotifications,
  type OwnerInboxNotification,
  type OwnerTitleWorkflow,
} from "./owner-notification-reconciliation.ts";

const base: OwnerInboxNotification = {
  id: "n1",
  category: "LICENSING",
  title: "Action needed: Malayalakkara Residency",
  message: "Upload missing documents and sign the agreement.",
  target_path: "/title/title-1?stage=Business",
  read_at: null,
  created_at: "2026-12-21T00:00:00.000Z",
  source_type: "bridge_title",
  source_id: "title-1",
  markable: true,
  actionNeeded: true,
  ctaLabel: "Review",
};

const accepted: OwnerTitleWorkflow = {
  titleId: "title-1",
  titleName: "Malayalakkara Residency",
  licenseStatus: "OWNER_ACCEPTED",
  chainOfTitleOwnerActionRequired: false,
};

test("the shared agreement step assigns the next action to the correct party", () => {
  assert.equal(getOwnerAgreementNextStep("PENDING_OWNER_ACCEPTANCE").nextActorLabel, "Owner");
  assert.equal(getOwnerAgreementNextStep("OWNER_ACCEPTED", false).nextActorLabel, "Bridge Legal");
  assert.equal(getOwnerAgreementNextStep("OWNER_ACCEPTED", true).nextActorLabel, "Owner — chain-of-title document");
  assert.equal(getOwnerAgreementNextStep("APPROVED").ownerActionRequired, false);
});

test("owner-accepted licence resolves stale upload and sign notifications", () => {
  const rows = reconcileOwnerNotifications([base], [accepted]);
  assert.equal(rows.length, 0);
});

test("owner-accepted licence suppresses the stale agreement-ready-to-sign notice", () => {
  const signReminder = {
    ...base,
    id: "sign-reminder",
    title: "Loop licence agreement ready to sign",
    message: "Bridge sent the agreement. Review and Accept & sign.",
  };
  assert.equal(reconcileOwnerNotifications([signReminder], [accepted]).length, 0);
});

test("licence reconciliation does not hide an independent trailer replacement request", () => {
  const trailer = {
    ...base,
    id: "trailer",
    title: "Trailer replacement requested: Malayalakkara Residency",
    message: "Please upload a replacement trailer for the title.",
  };
  const rows = reconcileOwnerNotifications([trailer], [accepted]);
  assert.deepEqual(rows.map((row) => row.id), ["trailer"]);
});

test("owner-accepted licence creates one precise task only when chain of title is genuinely pending", () => {
  const rows = reconcileOwnerNotifications([base], [
    { ...accepted, chainOfTitleOwnerActionRequired: true },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "owner-chain-of-title:title-1");
  assert.match(rows[0].title, /Chain-of-title document needed/);
  assert.equal(rows[0].actionNeeded, true);
  assert.equal(rows[0].markable, false);
});

test("pending owner acceptance keeps the current sign request and hides old upload reminders", () => {
  const sign = { ...base, id: "sign", title: "Loop licence agreement ready to sign", message: "Review and sign the agreement." };
  const upload = { ...base, id: "upload", title: "Action needed: Malayalakkara Residency", message: "Upload missing documents." };
  const proposal = { ...base, id: "proposal", title: "Digital licence proposed", message: "Review the terms and accept only if authorised." };
  const rows = reconcileOwnerNotifications([upload, proposal, sign], [
    { ...accepted, licenseStatus: "PENDING_OWNER_ACCEPTANCE" },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ["sign"]);
});

test("pending owner acceptance creates a live sign action when no stored reminder exists", () => {
  const rows = reconcileOwnerNotifications([], [
    { ...accepted, licenseStatus: "PENDING_OWNER_ACCEPTANCE" },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "owner-agreement-sign:title-1");
  assert.equal(rows[0].ctaLabel, "Review & sign");
  assert.equal(rows[0].actionNeeded, true);
});

test("unrelated inbox items and titles without a current licence remain visible", () => {
  const unrelated = { ...base, id: "other", source_type: "story_concept", source_id: "story-1" };
  const unknownTitle = { ...base, id: "unknown", source_id: "title-2" };
  const rows = reconcileOwnerNotifications([unrelated, unknownTitle], [accepted]);
  assert.deepEqual(rows.map((row) => row.id), ["other", "unknown"]);
});

test("stale included-with-plan notification is hidden under the TVOD model", () => {
  const stale = {
    ...base,
    id: "included-plan",
    title: "Included with Crayons Loop plan: Jananam 1947 Pranayam Thudarunnu",
    message:
      "Your film is now included with Crayons Loop subscription plans (SVOD) on the same licence window and 80:20 split. The ₹99/48-hour rental remains for viewers without a plan.",
  };
  // Hidden with a current workflow, and also when no workflow row matches
  // (the stored row predates the 2026-12-26 include-in-plan removal).
  assert.equal(reconcileOwnerNotifications([stale], [accepted]).length, 0);
  assert.equal(
    reconcileOwnerNotifications([{ ...stale, source_type: null, source_id: null }], []).length,
    0,
  );
});

test("correct TVOD and not-included notifications stay visible", () => {
  const tvod = {
    ...base,
    id: "tvod",
    title: "Live on Crayons Loop: Jananam 1947 Pranayam Thudarunnu",
    message: "Viewers rent the film for ₹99 for 48 hours after an active plan.",
  };
  const notIncluded = {
    ...base,
    id: "not-included",
    title: "Plan update: Jananam 1947 Pranayam Thudarunnu",
    message: "The film is not included with the subscription plan; rental stays ₹99/48 hours.",
  };
  const rows = reconcileOwnerNotifications([tvod, notIncluded], []);
  assert.deepEqual(rows.map((row) => row.id), ["tvod", "not-included"]);
});

test("approved licences do not replay old owner action reminders", () => {
  const rows = reconcileOwnerNotifications([base], [
    { ...accepted, licenseStatus: "APPROVED", chainOfTitleOwnerActionRequired: true },
  ]);
  assert.equal(rows.length, 0);
});

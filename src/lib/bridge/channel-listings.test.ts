import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canManageChannels,
  canViewPrivateListing,
  channelBadge,
  completenessPercent,
  isPrivateListingFieldSafe,
  missingSubmissionItems,
  routingReadiness,
} from "./channel-listings-logic.ts";

test("private listings: only approved accounts of the same channel", () => {
  assert.equal(canViewPrivateListing("buyer", null, "buyer", "approved"), true);
  assert.equal(canViewPrivateListing("investor", null, "investor", "approved"), true);
  // unapproved / pending / rejected / never requested
  assert.equal(canViewPrivateListing("buyer", null, "buyer", "pending"), false);
  assert.equal(canViewPrivateListing("buyer", null, "buyer", "rejected"), false);
  assert.equal(canViewPrivateListing("buyer", null, "buyer", "none"), false);
  // wrong channel never crosses over
  assert.equal(canViewPrivateListing("buyer", null, "investor", "approved"), false);
  assert.equal(canViewPrivateListing("investor", null, "buyer", "approved"), false);
  // creators/studios/public-facing roles and internal roles cannot use it
  assert.equal(canViewPrivateListing("independent_creator", null, "buyer", "approved"), false);
  assert.equal(canViewPrivateListing("studio", null, "investor", "approved"), false);
  assert.equal(canViewPrivateListing("buyer", "super_admin", "buyer", "approved"), false);
});

test("only verified Super Admin manages channels", () => {
  assert.equal(canManageChannels("super_admin", true), true);
  assert.equal(canManageChannels("super_admin", false), false);
  assert.equal(canManageChannels("admin", true), false);
  assert.equal(canManageChannels(null, true), false);
});

test("badge claims cleared only when rights + legal + QC all pass", () => {
  assert.equal(channelBadge({ rightsValid: true, legalApproved: true, qcPassed: true }).cleared, true);
  assert.equal(channelBadge({ rightsValid: false, legalApproved: true, qcPassed: true }).cleared, false);
  assert.equal(channelBadge({ rightsValid: true, legalApproved: false, qcPassed: true }).cleared, false);
  assert.equal(channelBadge({ rightsValid: true, legalApproved: true, qcPassed: false }).cleared, false);
  assert.match(channelBadge({ rightsValid: false, legalApproved: false, qcPassed: false }).label, /enquiries open/i);
});

test("completeness lists exactly what is missing", () => {
  const full = { synopsis: "s", language: "Malayalam", year: 2024, runtimeMinutes: 120, posterKey: "p", masterKey: "m" };
  assert.deepEqual(missingSubmissionItems(full), []);
  assert.equal(completenessPercent(full), 100);
  const partial = { ...full, posterKey: null, masterKey: null };
  assert.deepEqual(missingSubmissionItems(partial), ["Poster / artwork", "Master film"]);
  assert.equal(completenessPercent(partial), 67);
});

test("private listing fields never include keys, docs or owner contacts", () => {
  for (const unsafe of ["masterKey", "posterKey", "ownerUserId", "ownerEmail", "agreementUrl", "screenerUrl"]) {
    assert.equal(isPrivateListingFieldSafe(unsafe), false, unsafe);
  }
  assert.equal(isPrivateListingFieldSafe("synopsis"), true);
});

test("routing readiness is auto-evaluated; humans only decide the channel", () => {
  const full = { synopsis: "s", language: "Malayalam", year: 2024, runtimeMinutes: 120, posterKey: "p", masterKey: "m" };
  assert.equal(routingReadiness(full, { rightsValid: true, legalApproved: true, qcPassed: true }).ready, true);
  const blocked = routingReadiness({ ...full, masterKey: null }, { rightsValid: false, legalApproved: true, qcPassed: true });
  assert.equal(blocked.ready, false);
  assert.deepEqual(blocked.blockers, ["Missing master film", "Rights grant not VALID"]);
});

test("badge label does not reveal internal gate names to buyers/investors", () => {
  for (const gates of [
    { rightsValid: true, legalApproved: true, qcPassed: true },
    { rightsValid: false, legalApproved: false, qcPassed: false },
  ]) {
    assert.doesNotMatch(channelBadge(gates).label, /rights|legal|QC|VALID/i);
  }
});

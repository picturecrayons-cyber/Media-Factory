import assert from "node:assert/strict";
import test from "node:test";
import {
  accountTypeForInviteRole,
  canManageInvites,
  canViewMappedTitle,
  channelForInviteRole,
  inviteStatus,
  mappedTitleBadge,
  validateLoopInvite,
} from "./invite-mapping-logic.ts";

test("invite roles map to account types and channels", () => {
  assert.equal(accountTypeForInviteRole("creator"), "independent_creator");
  assert.equal(accountTypeForInviteRole("cinema_owner"), "independent_creator");
  assert.equal(accountTypeForInviteRole("buyer"), "buyer");
  assert.equal(accountTypeForInviteRole("investor"), "investor");
  assert.equal(channelForInviteRole("buyer"), "buyer");
  assert.equal(channelForInviteRole("investor"), "investor");
  assert.equal(channelForInviteRole("cinema_owner"), "owner");
  assert.equal(channelForInviteRole("creator"), null);
  assert.equal(channelForInviteRole("studio"), null);
});

test("only verified Super Admin manages invites and mapping", () => {
  assert.equal(canManageInvites("super_admin", true), true);
  assert.equal(canManageInvites("super_admin", false), false);
  assert.equal(canManageInvites("admin", true), false);
  assert.equal(canManageInvites(null, true), false);
});

test("mapped title visibility is private and scoped", () => {
  assert.equal(canViewMappedTitle("buyer", null, "buyer", "account", "u1", "u1"), true);
  assert.equal(canViewMappedTitle("buyer", null, "buyer", "account", "u1", "u2"), false);
  assert.equal(canViewMappedTitle("buyer", null, "buyer", "all_approved", null, "u2"), true);
  assert.equal(canViewMappedTitle("investor", null, "buyer", "all_approved", null, "u2"), false);
  assert.equal(canViewMappedTitle("buyer", "super_admin", "buyer", "all_approved", null, "u1"), false);
  assert.equal(canViewMappedTitle("independent_creator", null, "owner", "account", "u1", "u1"), true);
  assert.equal(canViewMappedTitle("independent_creator", null, "owner", "account", "u1", "u2"), false);
});

test("invite status derives from accept/revoke/expiry", () => {
  const future = new Date(Date.now() + 86400000);
  const past = new Date(Date.now() - 86400000);
  assert.equal(inviteStatus({ acceptedAt: past, revokedAt: null, expiresAt: past }), "accepted");
  assert.equal(inviteStatus({ acceptedAt: null, revokedAt: past, expiresAt: future }), "revoked");
  assert.equal(inviteStatus({ acceptedAt: null, revokedAt: null, expiresAt: past }), "expired");
  assert.equal(inviteStatus({ acceptedAt: null, revokedAt: null, expiresAt: future }), "pending");
});

test("badge never claims cleared without all gates", () => {
  assert.match(mappedTitleBadge({ rightsValid: true, legalApproved: true, qcPassed: true }), /cleared/);
  assert.match(mappedTitleBadge({ rightsValid: false, legalApproved: true, qcPassed: true }), /enquiries open/);
  assert.match(mappedTitleBadge({ rightsValid: true, legalApproved: false, qcPassed: true }), /enquiries open/);
});

test("comp preview requires explicit bounded hours", () => {
  assert.equal(validateLoopInvite("rent", null), null);
  assert.equal(validateLoopInvite("comp_preview", 48), null);
  assert.ok(validateLoopInvite("comp_preview", null));
  assert.ok(validateLoopInvite("comp_preview", 9999));
  assert.ok(validateLoopInvite("free", null));
});

import { loopInviteEligibility, mappingEligibility, titleOptionLabel } from "./invite-mapping-logic.ts";

const ready = {
  name: "Jananam 1947", status: "LICENSING_READY", archived: false,
  rightsValid: true, legalApproved: true, qcPassed: true,
};

test("mapping eligibility is fail-closed on draft/test/archived/gates", () => {
  assert.equal(mappingEligibility(ready).eligible, true);
  for (const status of ["DRAFT", "UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]) {
    assert.equal(mappingEligibility({ ...ready, status }).eligible, false, status);
  }
  assert.equal(mappingEligibility({ ...ready, name: "TEST Bridge ekdknkd" }).eligible, false);
  assert.equal(mappingEligibility({ ...ready, archived: true }).eligible, false);
  assert.match(mappingEligibility({ ...ready, rightsValid: false }).blockers.join(), /Rights/);
  assert.match(mappingEligibility({ ...ready, legalApproved: false }).blockers.join(), /Legal/);
  assert.match(mappingEligibility({ ...ready, qcPassed: false }).blockers.join(), /QC/);
});

test("loop invite needs active authorised publication", () => {
  assert.equal(loopInviteEligibility({ name: "Jananam 1947", loopAuthorized: true }).eligible, true);
  assert.equal(loopInviteEligibility({ name: "Pranayam 1947", loopAuthorized: false }).eligible, false);
  assert.equal(loopInviteEligibility({ name: "test story", loopAuthorized: true }).eligible, false);
  assert.equal(loopInviteEligibility({ name: "Jananam 1947", archived: true, loopAuthorized: true }).eligible, false);
});

test("duplicate names disambiguated by canonical id", () => {
  const a = titleOptionLabel({ id: "aaaaaaaa1111", name: "Aandaal", language: "Malayalam", year: 2024, status: "DRAFT" });
  const b = titleOptionLabel({ id: "bbbbbbbb2222", name: "Aandaal", language: "Malayalam", year: 2024, status: "DRAFT" });
  assert.notEqual(a, b);
  assert.match(a, /#aaaaaaaa/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { BRIDGE_PRIVACY_VERSION, BRIDGE_TERMS_VERSION, normalizeSignupLegalAcceptance } from "./legal-acceptance.ts";

test("accepts the current versioned signup consent", () => {
  const accepted = normalizeSignupLegalAcceptance({
    termsAccepted: true,
    privacyAccepted: true,
    termsVersion: BRIDGE_TERMS_VERSION,
    privacyVersion: BRIDGE_PRIVACY_VERSION,
    clientAcknowledgedAt: "2026-12-09T10:00:00.000Z",
  });
  assert.deepEqual(accepted, {
    termsVersion: BRIDGE_TERMS_VERSION,
    privacyVersion: BRIDGE_PRIVACY_VERSION,
    clientAcknowledgedAt: "2026-12-09T10:00:00.000Z",
  });
});

test("rejects missing, unchecked, stale, and invalid consent", () => {
  assert.equal(normalizeSignupLegalAcceptance(null), null);
  assert.equal(normalizeSignupLegalAcceptance({ termsAccepted: true }), null);
  assert.equal(normalizeSignupLegalAcceptance({
    termsAccepted: true, privacyAccepted: false,
    termsVersion: BRIDGE_TERMS_VERSION, privacyVersion: BRIDGE_PRIVACY_VERSION,
    clientAcknowledgedAt: "2026-12-09T10:00:00.000Z",
  }), null);
  assert.equal(normalizeSignupLegalAcceptance({
    termsAccepted: true, privacyAccepted: true,
    termsVersion: "old", privacyVersion: BRIDGE_PRIVACY_VERSION,
    clientAcknowledgedAt: "2026-12-09T10:00:00.000Z",
  }), null);
  assert.equal(normalizeSignupLegalAcceptance({
    termsAccepted: true, privacyAccepted: true,
    termsVersion: BRIDGE_TERMS_VERSION, privacyVersion: BRIDGE_PRIVACY_VERSION,
    clientAcknowledgedAt: "not-a-date",
  }), null);
});

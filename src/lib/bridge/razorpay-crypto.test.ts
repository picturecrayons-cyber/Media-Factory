import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  paymentVerifyBody,
  razorpaySignature,
  verifyRazorpaySignature,
  isRazorpayKeyAllowedForMode,
} from "./razorpay-crypto.ts";

describe("razorpay signatures", () => {
  it("accepts a matching HMAC and rejects a flipped bit", () => {
    const secret = "whsec_test";
    const body = paymentVerifyBody("order_1", "pay_1");
    const sig = razorpaySignature(secret, body);
    assert.equal(verifyRazorpaySignature({ secret, body, signature: sig }), true);
    const flipped = `${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;
    assert.equal(verifyRazorpaySignature({ secret, body, signature: flipped }), false);
    assert.equal(verifyRazorpaySignature({ secret, body, signature: null }), false);
  });
});

describe("explicit Razorpay environment mode", () => {
  it("accepts only test keys in test mode", () => {
    assert.equal(isRazorpayKeyAllowedForMode("rzp_test_abc", "test"), true);
    assert.equal(isRazorpayKeyAllowedForMode("rzp_live_abc", "test"), false);
  });
  it("accepts only live keys in live mode", () => {
    assert.equal(isRazorpayKeyAllowedForMode("rzp_live_abc", "live"), true);
    assert.equal(isRazorpayKeyAllowedForMode("rzp_test_abc", "live"), false);
  });
  it("fails closed for unknown explicit modes and missing keys", () => {
    assert.equal(isRazorpayKeyAllowedForMode("rzp_test_abc", "staging-ish"), false);
    assert.equal(isRazorpayKeyAllowedForMode(undefined, "test"), false);
  });
  it("fails closed when the mode is missing", () => {
    assert.equal(isRazorpayKeyAllowedForMode("rzp_live_abc", undefined), false);
    assert.equal(isRazorpayKeyAllowedForMode("rzp_test_abc", undefined), false);
  });
});

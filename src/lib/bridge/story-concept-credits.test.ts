import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canConsumeCredit,
  creditStatusAfterSubmission,
  formatInrPaise,
  storyConceptAccess,
  storyConceptCreatorFeePaise,
  storyConceptFeePendingConfirmation,
  STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE,
} from "./story-concept-credits.ts";
import {
  paymentVerifyBody,
  razorpaySignature,
  verifyRazorpaySignature,
} from "./razorpay-crypto.ts";

describe("story concept creator fee config", () => {
  it("defaults to the ₹499 preview price, flagged pending confirmation", () => {
    assert.equal(storyConceptCreatorFeePaise({}), 49_900);
    assert.equal(STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE, 49_900);
    assert.equal(storyConceptFeePendingConfirmation({}), true);
    assert.equal(formatInrPaise(49_900), "₹499");
  });

  it("server env overrides the price from the single config point", () => {
    const env = { STORY_CONCEPT_CREATOR_FEE_PAISE: "99900" };
    assert.equal(storyConceptCreatorFeePaise(env), 99_900);
    assert.equal(storyConceptFeePendingConfirmation(env), false);
  });

  it("rejects tampered/invalid configured amounts back to the default", () => {
    for (const bad of ["0", "-100", "abc", "10.5", "99999999999"]) {
      assert.equal(
        storyConceptCreatorFeePaise({ STORY_CONCEPT_CREATOR_FEE_PAISE: bad }),
        49_900,
        bad,
      );
    }
  });
});

describe("story concept access decision", () => {
  it("creator without a credit is blocked and must pay", () => {
    const a = storyConceptAccess({
      accountType: "independent_creator",
      creditsAvailable: 0,
    });
    assert.equal(a.mode, "creator_pay");
    assert.equal(a.canSubmit, false);
    assert.equal(a.needsPayment, true);
  });

  it("creator with a credit can submit and consumes exactly one", () => {
    const a = storyConceptAccess({
      accountType: "independent_creator",
      creditsAvailable: 2,
    });
    assert.equal(a.mode, "creator_credit");
    assert.equal(a.canSubmit, true);
    assert.equal(a.consumesCredit, true);
  });

  it("studio access is unchanged and never charged", () => {
    const a = storyConceptAccess({ accountType: "studio", creditsAvailable: 0 });
    assert.equal(a.mode, "studio");
    assert.equal(a.canSubmit, true);
    assert.equal(a.needsPayment, false);
    assert.equal(a.consumesCredit, false);
  });

  it("internal roles keep the staff path", () => {
    const a = storyConceptAccess({
      accountType: "independent_creator",
      internalRole: "super_admin",
      creditsAvailable: 0,
    });
    assert.equal(a.mode, "internal");
    assert.equal(a.canSubmit, true);
    assert.equal(a.consumesCredit, false);
  });

  it("buyer/investor accounts cannot submit", () => {
    for (const accountType of ["buyer", "investor"]) {
      const a = storyConceptAccess({ accountType, creditsAvailable: 5 });
      assert.equal(a.mode, "forbidden");
      assert.equal(a.canSubmit, false);
    }
  });
});

describe("credit lifecycle", () => {
  it("available credit persists until consumed by a submission", () => {
    assert.equal(canConsumeCredit("available"), true);
    assert.equal(creditStatusAfterSubmission("available"), "consumed");
  });

  it("consumed/refunded credits cannot be spent again (no double-spend)", () => {
    assert.equal(canConsumeCredit("consumed"), false);
    assert.equal(canConsumeCredit("refunded"), false);
    assert.equal(creditStatusAfterSubmission("consumed"), "consumed");
    assert.equal(creditStatusAfterSubmission("refunded"), "refunded");
  });
});

describe("payment verification used for credit grant", () => {
  it("accepts a genuine Razorpay signature and rejects a forged one", () => {
    const secret = "test_key_secret";
    const body = paymentVerifyBody("order_story_1", "pay_story_1");
    const sig = razorpaySignature(secret, body);
    assert.equal(verifyRazorpaySignature({ secret, body, signature: sig }), true);
    assert.equal(
      verifyRazorpaySignature({ secret, body, signature: "0".repeat(sig.length) }),
      false,
    );
    assert.equal(verifyRazorpaySignature({ secret, body, signature: null }), false);
    // A signature for a different order/payment pair must not verify.
    assert.equal(
      verifyRazorpaySignature({
        secret,
        body: paymentVerifyBody("order_story_2", "pay_story_1"),
        signature: sig,
      }),
      false,
    );
  });
});

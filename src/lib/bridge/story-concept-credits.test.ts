import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canConsumeCredit,
  creditStatusAfterSubmission,
  formatInrPaise,
  isStoryConceptSubmission,
  storyConceptAccess,
  storyConceptCreatorFeePaise,
  storyConceptFeePendingConfirmation,
  storyConceptPaymentState,
  storyConceptTaxConfiguration,
  storyConceptTaxPaise,
  STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE,
} from "./story-concept-credits.ts";
import {
  paymentVerifyBody,
  razorpaySignature,
  verifyRazorpaySignature,
} from "./razorpay-crypto.ts";

describe("story concept creator fee config", () => {
  it("uses the approved ₹1,499 base price and does not accept client/environment overrides", () => {
    assert.equal(storyConceptCreatorFeePaise(), 149_900);
    assert.equal(STORY_CONCEPT_CREATOR_FEE_DEFAULT_PAISE, 149_900);
    assert.equal(storyConceptFeePendingConfirmation(), false);
    assert.equal(formatInrPaise(149_900), "₹1,499");
  });

  it("keeps checkout tax-gated until verified rate and evidence exist", () => {
    assert.deepEqual(storyConceptTaxConfiguration({}), { ready: false, rateBps: null, evidenceRef: null });
    assert.equal(storyConceptTaxConfiguration({ STORY_CONCEPT_GST_RATE_BPS: "1800", STORY_CONCEPT_GST_EVIDENCE_REF: "CA-REF-1234" }).ready, false);
    assert.deepEqual(storyConceptTaxConfiguration({ STORY_CONCEPT_GST_VERIFIED: "true", STORY_CONCEPT_GST_RATE_BPS: "1800", STORY_CONCEPT_GST_EVIDENCE_REF: "CA-REF-1234" }), { ready: true, rateBps: 1800, evidenceRef: "CA-REF-1234" });
  });

  it("calculates tax only from an explicitly supplied verified rate", () => {
    assert.equal(storyConceptTaxPaise(149_900, 1800), 26_982);
    assert.equal(storyConceptTaxPaise(149_900, 0), 0);
    assert.throws(() => storyConceptTaxPaise(-1, 1800));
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

describe("concept payment / QC separation", () => {
  it("created checkout is not paid and grants no credit", () => {
    const s = storyConceptPaymentState({ paymentStatus: "created", creditStatus: null });
    assert.equal(s.code, "checkout_started");
    assert.match(s.label, /not paid yet/);
  });
  it("captured payment with credit is the only paid-credit state", () => {
    assert.equal(
      storyConceptPaymentState({ paymentStatus: "captured", creditStatus: "available" }).code,
      "paid_credit_granted",
    );
    assert.equal(
      storyConceptPaymentState({ paymentStatus: "captured", creditStatus: null }).code,
      "paid_credit_missing",
    );
    assert.equal(
      storyConceptPaymentState({ paymentStatus: "failed", creditStatus: null }).code,
      "payment_failed",
    );
  });
  it("story concepts are identified for the finished-film QC guard", () => {
    assert.equal(isStoryConceptSubmission("story_concept"), true);
    assert.equal(isStoryConceptSubmission("finished_film"), false);
    assert.equal(isStoryConceptSubmission(null), false);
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

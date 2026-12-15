import test from "node:test";
import assert from "node:assert/strict";
import { BRIDGE_PRICING_CATALOG, calculateBridgeTax } from "./pricing-catalog.ts";
import {
  calculateBreakEvenEvents,
  calculateContractualAllocation,
  calculateTransactionNet,
  summarizeRevenue,
} from "./financial-model.ts";

test("Bridge proposed membership prices remain inactive and cannot enable checkout", () => {
  for (const code of ["CREATOR_PLUS", "STUDIO_MEMBERSHIP", "BUYER_PRO"]) {
    const item = BRIDGE_PRICING_CATALOG.find((entry) => entry.code === code);
    assert.equal(item?.status, "proposed_inactive");
    assert.equal(item?.checkoutEnabled, false);
  }
});

test("approved Story / Concept price is recorded as a reference, not live checkout", () => {
  const item = BRIDGE_PRICING_CATALOG.find((entry) => entry.code === "STORY_CONCEPT_CURATION");
  assert.equal(item?.amountPaise, 149900);
  assert.equal(item?.status, "approved_reference");
  assert.equal(item?.checkoutEnabled, false);
});

test("tax is not guessed when Finance has not configured a GST rate", () => {
  assert.deepEqual(calculateBridgeTax({ taxableAmountPaise: 149900 }), {
    taxableAmountPaise: 149900, gstRateBps: null, gstAmountPaise: null,
    requiresFinanceTaxConfiguration: true,
  });
  assert.equal(calculateBridgeTax({ taxableAmountPaise: 10000, gstRateBps: 1800 }).gstAmountPaise, 1800);
});

test("transaction net separates refunds, tax, gateway fees and direct costs", () => {
  const result = calculateTransactionNet({
    grossCapturedPaise: 9900, refundsPaise: 0, taxPayablePaise: 0,
    paymentFeesPaise: 250, directCostsPaise: 500,
  });
  assert.equal(result.netContributionPaise, 9150);
});

test("contractual allocation requires an explicit percentage and never authorizes payout", () => {
  const result = calculateContractualAllocation({ settlementBasePaise: 9150, rightsHolderShareBps: 8000 });
  assert.equal(result.rightsHolderPayablePaise, 7320);
  assert.equal(result.platformRemainderPaise, 1830);
  assert.equal(result.payoutAuthorized, false);
});

test("Bridge and Loop revenue are reported separately", () => {
  const result = summarizeRevenue([
    { platform: "BRIDGE", stream: "curation", amountPaise: 149900 },
    { platform: "LOOP", stream: "tvod_rental", amountPaise: 9900 },
  ]);
  assert.equal(result.BRIDGE.totalPaise, 149900);
  assert.equal(result.LOOP.totalPaise, 9900);
});

test("break-even uses contribution after costs", () => {
  assert.equal(calculateBreakEvenEvents({
    monthlyFixedCostsPaise: 1000000, contributionPerEventPaise: 2500,
  }), 400);
});

test("GST rejects invalid rates and unsafe calculation results", () => {
  assert.throws(() => calculateBridgeTax({ taxableAmountPaise: 10000, gstRateBps: 10001 }));
  assert.throws(() => calculateBridgeTax({ taxableAmountPaise: Number.MAX_SAFE_INTEGER, gstRateBps: 10000 }));
});

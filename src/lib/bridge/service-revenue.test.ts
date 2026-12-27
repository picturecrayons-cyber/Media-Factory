import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateServiceLine,
  calculateRefundSplit,
  calculateNetProfit,
  deriveMarkupUnitPricePaise,
  grossMarginPercentForMarkup,
  assertLineMarkupInRange,
} from "./commercial-math.ts";

test("service line respects quantity and minimum", () => {
  assert.deepEqual(
    calculateServiceLine({
      unitPricePaise: 1000,
      minimumPricePaise: 2500,
      quantity: 2,
      costBasisPaise: 500,
    }),
    {
      lineTotalPaise: 2500,
      costPaise: 1000,
      estimatedMarginPaise: 1500,
    },
  );
});

test("refund split proportionally separates tax from customer refund", () => {
  assert.deepEqual(
    calculateRefundSplit({
      refundTotalPaise: 2950,
      invoiceSubtotalPaise: 5000,
      invoiceTaxPaise: 900,
      invoiceTotalPaise: 5900,
    }),
    {
      refundRevenuePaise: 2500,
      refundTaxPaise: 450,
    },
  );
});

test("net profit follows Bridge commercial formula", () => {
  assert.equal(
    calculateNetProfit({
      revenuePaise: 100000,
      refundsPaise: 5000,
      taxPaise: 18000,
      paymentFeesPaise: 2000,
      operatingCostsPaise: 25000,
      passThroughCostsPaise: 3000,
      settlementsPaise: 10000,
    }),
    37000,
  );
});

test("markup derivation is 2x-3x cost, ex-GST", () => {
  assert.equal(deriveMarkupUnitPricePaise({ costBasisPaise: 100000, markupPercent: 100 }), 200000);
  assert.equal(deriveMarkupUnitPricePaise({ costBasisPaise: 100000, markupPercent: 200 }), 300000);
  assert.equal(deriveMarkupUnitPricePaise({ costBasisPaise: 333, markupPercent: 100 }), 666);
  assert.throws(() => deriveMarkupUnitPricePaise({ costBasisPaise: 1000, markupPercent: 99.99 }), /MARKUP_OUT_OF_RANGE/);
  assert.throws(() => deriveMarkupUnitPricePaise({ costBasisPaise: 1000, markupPercent: 200.01 }), /MARKUP_OUT_OF_RANGE/);
  assert.throws(() => deriveMarkupUnitPricePaise({ costBasisPaise: 0, markupPercent: 150 }), /COST_BASIS_REQUIRED/);
  assert.equal(grossMarginPercentForMarkup(100), 50);
});

test("line markup outside 100%-200% fails closed", () => {
  assert.doesNotThrow(() => assertLineMarkupInRange({ lineTotalPaise: 2500, lineCostPaise: 1000 }));
  assert.throws(() => assertLineMarkupInRange({ lineTotalPaise: 1999, lineCostPaise: 1000 }), /MARKUP_OUT_OF_RANGE/);
  assert.throws(() => assertLineMarkupInRange({ lineTotalPaise: 3001, lineCostPaise: 1000 }), /MARKUP_OUT_OF_RANGE/);
  assert.throws(() => calculateServiceLine({ unitPricePaise: 1000, minimumPricePaise: 0, quantity: 1, costBasisPaise: 0 }), /MARKUP_OUT_OF_RANGE/);
});

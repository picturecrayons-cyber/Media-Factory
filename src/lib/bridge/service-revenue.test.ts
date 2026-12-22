import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateServiceLine,
  calculateRefundSplit,
  calculateNetProfit,
  calculateMinimumSellingPricePaise,
  calculateServiceTaxPaise,
} from "./commercial-math.ts";

test("service line respects quantity and minimum", () => {
  assert.deepEqual(
    calculateServiceLine({
      unitPricePaise: 1000,
      minimumPricePaise: 2500,
      quantity: 2,
      costBasisPaise: 300,
    }),
    {
      lineTotalPaise: 2500,
      costPaise: 600,
      estimatedMarginPaise: 1900,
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

test("minimum selling price covers evidenced cost at target gross margin", () => {
  assert.equal(calculateMinimumSellingPricePaise(8000, 20), 10000);
  assert.equal(calculateMinimumSellingPricePaise(10001, 25), 13335);
});

test("minimum selling price rejects missing cost or invalid margin", () => {
  assert.throws(() => calculateMinimumSellingPricePaise(0, 20), /Cost evidence/);
  assert.throws(() => calculateMinimumSellingPricePaise(1000, 0), /Target margin/);
  assert.throws(() => calculateMinimumSellingPricePaise(1000, 100), /Target margin/);
});

test("tax is calculated separately for each billable service", () => {
  assert.equal(
    calculateServiceTaxPaise(
      [
        { serviceCode: "SUBTITLE", lineTotalPaise: 10000, classification: "BILLABLE" },
        { serviceCode: "STORAGE", lineTotalPaise: 20000, classification: "PASS_THROUGH" },
        { serviceCode: "INTERNAL_QC", lineTotalPaise: 5000, classification: "INTERNAL" },
      ],
      [
        { serviceCode: "SUBTITLE", ratePercent: 18 },
        { serviceCode: "STORAGE", ratePercent: 5 },
      ],
    ),
    2800,
  );
});

test("tax calculation fails closed when a billable service has no tax treatment", () => {
  assert.throws(
    () => calculateServiceTaxPaise(
      [{ serviceCode: "DUBBING", lineTotalPaise: 10000, classification: "BILLABLE" }],
      [],
    ),
    /TAX_CONFIGURATION_REQUIRED:DUBBING/,
  );
});

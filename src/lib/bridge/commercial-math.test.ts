import test from "node:test";
import assert from "node:assert/strict";
import { calculateServiceLine, calculateRefundSplit, calculateNetProfit } from "./commercial-math.ts";

test("service line applies minimum and computes cost and margin", () => {
  assert.deepEqual(calculateServiceLine({
    unitPricePaise: 100, minimumPricePaise: 500, quantity: 2, costBasisPaise: 80,
  }), { lineTotalPaise: 500, costPaise: 160, estimatedMarginPaise: 340 });
});

test("service line rejects unsafe money and overflow", () => {
  assert.throws(() => calculateServiceLine({
    unitPricePaise: Number.MAX_SAFE_INTEGER + 1, minimumPricePaise: 0, quantity: 1, costBasisPaise: 0,
  }));
  assert.throws(() => calculateServiceLine({
    unitPricePaise: Number.MAX_SAFE_INTEGER, minimumPricePaise: 0, quantity: 2, costBasisPaise: 0,
  }));
});

test("refund split requires reconciled invoice and caps refund", () => {
  assert.deepEqual(calculateRefundSplit({
    refundTotalPaise: 550, invoiceSubtotalPaise: 1000, invoiceTaxPaise: 100, invoiceTotalPaise: 1100,
  }), { refundRevenuePaise: 500, refundTaxPaise: 50 });
  assert.throws(() => calculateRefundSplit({
    refundTotalPaise: 1200, invoiceSubtotalPaise: 1000, invoiceTaxPaise: 100, invoiceTotalPaise: 1100,
  }));
  assert.throws(() => calculateRefundSplit({
    refundTotalPaise: 10, invoiceSubtotalPaise: 1000, invoiceTaxPaise: 100, invoiceTotalPaise: 1200,
  }));
});

test("net profit rejects incomplete or unsafe ledger totals", () => {
  assert.equal(calculateNetProfit({
    revenuePaise: 1000, refundsPaise: 100, taxPaise: 90, paymentFeesPaise: 20,
    operatingCostsPaise: 200, passThroughCostsPaise: 50, settlementsPaise: 100,
  }), 440);
  assert.throws(() => calculateNetProfit({
    revenuePaise: Number.NaN, refundsPaise: 0, taxPaise: 0, paymentFeesPaise: 0,
    operatingCostsPaise: 0, passThroughCostsPaise: 0, settlementsPaise: 0,
  }));
});

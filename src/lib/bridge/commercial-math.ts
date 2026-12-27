// Founder pricing policy (27 Dec 2026): selling price is cost plus a
// 100%-200% markup on cost, ex-GST. Price therefore sits between 2x and
// 3x the recorded cost basis. Gross margin on price is 50%-66.7%.
export const MIN_MARKUP_PERCENT = 100;
export const MAX_MARKUP_PERCENT = 200;

export function deriveMarkupUnitPricePaise(input: {
  costBasisPaise: number;
  markupPercent: number;
}) {
  const cost = Number(input.costBasisPaise);
  const markup = Number(input.markupPercent);
  if (!Number.isInteger(cost) || cost <= 0) {
    throw new Error("COST_BASIS_REQUIRED: a positive integer cost basis (paise) is required");
  }
  if (!Number.isFinite(markup) || markup < MIN_MARKUP_PERCENT || markup > MAX_MARKUP_PERCENT) {
    throw new Error("MARKUP_OUT_OF_RANGE: markup must be between 100% and 200% on cost");
  }
  const markupBps = Math.round(markup * 100);
  // Ceil so integer-paise rounding never drops realised markup below target.
  return Math.ceil((cost * (10000 + markupBps)) / 10000);
}

export function grossMarginPercentForMarkup(markupPercent: number) {
  const markup = Number(markupPercent);
  if (!Number.isFinite(markup) || markup < MIN_MARKUP_PERCENT || markup > MAX_MARKUP_PERCENT) {
    throw new Error("MARKUP_OUT_OF_RANGE: markup must be between 100% and 200% on cost");
  }
  return Math.round((markup / (100 + markup)) * 100 * 10000) / 10000;
}

export function assertLineMarkupInRange(input: {
  lineTotalPaise: number;
  lineCostPaise: number;
}) {
  const total = Math.round(Number(input.lineTotalPaise));
  const cost = Math.round(Number(input.lineCostPaise));
  if (!Number.isFinite(total) || !Number.isFinite(cost) || cost <= 0 || total < 2 * cost || total > 3 * cost) {
    throw new Error("MARKUP_OUT_OF_RANGE: line price must be 2x-3x recorded cost (100%-200% markup)");
  }
}

export function calculateServiceLine(input: {
  unitPricePaise: number;
  minimumPricePaise: number;
  quantity: number;
  costBasisPaise: number;
}) {
  const unitPrice = Math.round(Number(input.unitPricePaise));
  const minimum = Math.round(Number(input.minimumPricePaise));
  const quantity = Number(input.quantity);
  const costBasis = Math.round(Number(input.costBasisPaise));
  if (![unitPrice, minimum, costBasis].every(Number.isFinite) || unitPrice < 0 || minimum < 0 || costBasis < 0) {
    throw new Error("Invalid money amount");
  }
  if (!Number.isFinite(quantity) || quantity < 0) throw new Error("Invalid quantity");
  const lineTotalPaise = Math.max(Math.round(unitPrice * quantity), minimum);
  const costPaise = Math.round(costBasis * quantity);
  assertLineMarkupInRange({ lineTotalPaise, lineCostPaise: costPaise });
  return {
    lineTotalPaise,
    costPaise,
    estimatedMarginPaise: lineTotalPaise - costPaise,
  };
}

export function calculateRefundSplit(input: {
  refundTotalPaise: number;
  invoiceSubtotalPaise: number;
  invoiceTaxPaise: number;
  invoiceTotalPaise: number;
}) {
  const refundTotalPaise = Math.round(Number(input.refundTotalPaise));
  const subtotal = Math.round(Number(input.invoiceSubtotalPaise));
  const tax = Math.round(Number(input.invoiceTaxPaise));
  const total = Math.round(Number(input.invoiceTotalPaise));
  if (![refundTotalPaise, subtotal, tax, total].every(Number.isFinite) || refundTotalPaise < 0 || subtotal < 0 || tax < 0 || total < 0) {
    throw new Error("Invalid refund amount");
  }
  if (refundTotalPaise === 0 || total === 0) return { refundRevenuePaise: 0, refundTaxPaise: 0 };
  const refundTaxPaise = Math.min(tax, Math.max(0, Math.round(refundTotalPaise * tax / total)));
  return {
    refundRevenuePaise: Math.max(0, refundTotalPaise - refundTaxPaise),
    refundTaxPaise,
  };
}

export function calculateNetProfit(input: {
  revenuePaise: number;
  refundsPaise: number;
  taxPaise: number;
  paymentFeesPaise: number;
  operatingCostsPaise: number;
  passThroughCostsPaise: number;
  settlementsPaise: number;
}) {
  return input.revenuePaise -
    input.refundsPaise -
    input.taxPaise -
    input.paymentFeesPaise -
    input.operatingCostsPaise -
    input.passThroughCostsPaise -
    input.settlementsPaise;
}

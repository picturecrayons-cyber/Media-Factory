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

/** Minimum price that recovers evidenced delivery cost at the target gross margin. */
export function calculateMinimumSellingPricePaise(costBasisPaise: number, targetMarginPercent: number): number {
  const cost = Math.round(Number(costBasisPaise));
  const margin = Number(targetMarginPercent);
  if (!Number.isFinite(cost) || cost <= 0) throw new Error("Cost evidence is required");
  if (!Number.isFinite(margin) || margin <= 0 || margin >= 100) throw new Error("Target margin must be greater than 0 and below 100");
  return Math.ceil(cost / (1 - margin / 100));
}

/** Apply the approved tax rate separately to each billable/pass-through service line. */
export function calculateServiceTaxPaise(
  lines: Array<{ serviceCode: string; lineTotalPaise: number; classification: string }>,
  taxRates: Array<{ serviceCode: string; ratePercent: number }>,
): number {
  const byService = new Map(taxRates.map((rate) => [rate.serviceCode, rate.ratePercent]));
  return lines.reduce((total, line) => {
    if (line.classification !== "BILLABLE" && line.classification !== "PASS_THROUGH") return total;
    const rate = byService.get(line.serviceCode);
    if (rate == null) throw new Error("TAX_CONFIGURATION_REQUIRED:" + line.serviceCode);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error("Invalid tax rate");
    if (!Number.isFinite(line.lineTotalPaise) || line.lineTotalPaise < 0) throw new Error("Invalid taxable line amount");
    return total + Math.round(line.lineTotalPaise * rate / 100);
  }, 0);
}

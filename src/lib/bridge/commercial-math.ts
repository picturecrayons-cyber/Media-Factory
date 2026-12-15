function safePaise(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${label}`);
  return value;
}

export function calculateServiceLine(input: {
  unitPricePaise: number;
  minimumPricePaise: number;
  quantity: number;
  costBasisPaise: number;
}) {
  const unitPrice = safePaise(input.unitPricePaise, "unit price");
  const minimum = safePaise(input.minimumPricePaise, "minimum price");
  const costBasis = safePaise(input.costBasisPaise, "cost basis");
  const quantity = Number(input.quantity);
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > 1_000_000_000) {
    throw new Error("Invalid quantity");
  }
  const rawLineTotal = unitPrice * quantity;
  const rawCost = costBasis * quantity;
  if (!Number.isFinite(rawLineTotal) || !Number.isFinite(rawCost) ||
      rawLineTotal > Number.MAX_SAFE_INTEGER || rawCost > Number.MAX_SAFE_INTEGER) {
    throw new Error("Service line exceeds safe money range");
  }
  const lineTotalPaise = Math.max(Math.round(rawLineTotal), minimum);
  const costPaise = Math.round(rawCost);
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
  const refundTotalPaise = safePaise(input.refundTotalPaise, "refund amount");
  const subtotal = safePaise(input.invoiceSubtotalPaise, "invoice subtotal");
  const tax = safePaise(input.invoiceTaxPaise, "invoice tax");
  const total = safePaise(input.invoiceTotalPaise, "invoice total");
  if (subtotal + tax !== total || !Number.isSafeInteger(total)) {
    throw new Error("Invoice totals do not reconcile");
  }
  if (refundTotalPaise > total) throw new Error("Refund exceeds invoice total");
  if (refundTotalPaise === 0 || total === 0) return { refundRevenuePaise: 0, refundTaxPaise: 0 };
  const refundTaxPaise = Math.min(tax, Math.max(0, Math.round(refundTotalPaise * tax / total)));
  return {
    refundRevenuePaise: refundTotalPaise - refundTaxPaise,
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
  const values = Object.values(input);
  if (!values.every(Number.isSafeInteger) || values.some((value) => value < 0)) {
    throw new Error("Invalid financial total");
  }
  const result = input.revenuePaise - input.refundsPaise - input.taxPaise -
    input.paymentFeesPaise - input.operatingCostsPaise -
    input.passThroughCostsPaise - input.settlementsPaise;
  if (!Number.isSafeInteger(result)) throw new Error("Financial total exceeds safe range");
  return result;
}

/**
 * Pure finance calculations shared by Bridge and reporting tests.
 * All amounts are integer paise. No function writes ledger or payout records.
 */

export type RevenuePlatform = "BRIDGE" | "LOOP";
export type RevenueStream =
  | "membership"
  | "curation"
  | "technical_services"
  | "licensing_commission"
  | "storage"
  | "dit"
  | "tvod_rental"
  | "digital_purchase"
  | "subscription"
  | "advertising";

export type RevenueEntry = {
  platform: RevenuePlatform;
  stream: RevenueStream;
  amountPaise: number;
};

function money(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`INVALID_${name.toUpperCase()}`);
  return value;
}

export function calculateTransactionNet(input: {
  grossCapturedPaise: number;
  refundsPaise: number;
  taxPayablePaise: number;
  paymentFeesPaise: number;
  directCostsPaise: number;
}) {
  const gross = money(input.grossCapturedPaise, "gross");
  const refunds = money(input.refundsPaise, "refunds");
  const tax = money(input.taxPayablePaise, "tax");
  const fees = money(input.paymentFeesPaise, "payment_fees");
  const costs = money(input.directCostsPaise, "direct_costs");
  if (refunds + tax + fees + costs > gross) {
    throw new Error("DEDUCTIONS_EXCEED_GROSS");
  }
  return {
    grossCapturedPaise: gross,
    refundsPaise: refunds,
    taxPayablePaise: tax,
    paymentFeesPaise: fees,
    directCostsPaise: costs,
    netContributionPaise: gross - refunds - tax - fees - costs,
  };
}

/**
 * Calculate an illustrative rights-holder allocation only when the contract
 * explicitly supplies the basis and percentage. This does not authorize payout.
 */
export function calculateContractualAllocation(input: {
  settlementBasePaise: number;
  rightsHolderShareBps: number;
}) {
  const base = money(input.settlementBasePaise, "settlement_base");
  const share = Math.round(input.rightsHolderShareBps);
  if (!Number.isSafeInteger(share) || share < 0 || share > 10000) {
    throw new Error("INVALID_CONTRACT_SHARE");
  }
  const rightsHolderPayablePaise = Math.round((base * share) / 10000);
  return {
    settlementBasePaise: base,
    rightsHolderShareBps: share,
    rightsHolderPayablePaise,
    platformRemainderPaise: base - rightsHolderPayablePaise,
    payoutAuthorized: false as const,
  };
}

export function summarizeRevenue(entries: RevenueEntry[]) {
  const totals = {
    BRIDGE: { totalPaise: 0, streams: {} as Record<string, number> },
    LOOP: { totalPaise: 0, streams: {} as Record<string, number> },
  };
  for (const entry of entries) {
    const amount = money(entry.amountPaise, "revenue_entry");
    totals[entry.platform].totalPaise += amount;
    totals[entry.platform].streams[entry.stream] =
      (totals[entry.platform].streams[entry.stream] ?? 0) + amount;
  }
  return totals;
}

/** Break-even volume using a contribution margin per paid event, not gross sales. */
export function calculateBreakEvenEvents(input: {
  monthlyFixedCostsPaise: number;
  contributionPerEventPaise: number;
}) {
  const fixed = money(input.monthlyFixedCostsPaise, "fixed_costs");
  const contribution = money(input.contributionPerEventPaise, "contribution");
  if (contribution === 0) throw new Error("ZERO_EVENT_CONTRIBUTION");
  return Math.ceil(fixed / contribution);
}

/**
 * Crayons Bridge commercial catalogue.
 *
 * This is a planning/control-plane catalogue, not an order/checkout authority.
 * Proposed prices are deliberately inactive. Finance must separately configure
 * a versioned service rate and explicitly activate it after release approval.
 */

export type PricingStatus =
  | "approved_reference"
  | "proposed_inactive"
  | "free_entry"
  | "quote_only"
  | "usage_quoted";

export type BridgePriceItem = {
  code: string;
  name: string;
  segment: "creator" | "studio" | "buyer" | "enterprise" | "service";
  status: PricingStatus;
  amountPaise: number | null;
  billing: "one_time" | "monthly" | "annual" | "usage" | "custom";
  taxTreatment: "plus_applicable_gst" | "tax_to_be_confirmed" | "not_applicable";
  checkoutEnabled: false;
  notes: string;
};

export const BRIDGE_PRICING_CATALOG = [
  {
    code: "STORY_CONCEPT_CURATION",
    name: "Story / Concept Curation",
    segment: "creator",
    status: "approved_reference",
    amountPaise: 149900,
    billing: "one_time",
    taxTreatment: "plus_applicable_gst",
    checkoutEnabled: false,
    notes: "Approved introductory reference price. Checkout remains separately gated.",
  },
  {
    code: "CREATOR_FREE",
    name: "Independent Creator",
    segment: "creator",
    status: "free_entry",
    amountPaise: 0,
    billing: "monthly",
    taxTreatment: "not_applicable",
    checkoutEnabled: false,
    notes: "Free account entry; no paid membership entitlement implied.",
  },
  {
    code: "STUDIO_FREE",
    name: "Studio",
    segment: "studio",
    status: "free_entry",
    amountPaise: 0,
    billing: "monthly",
    taxTreatment: "not_applicable",
    checkoutEnabled: false,
    notes: "Free initial account entry; paid capabilities remain separately gated.",
  },
  {
    code: "CREATOR_PLUS",
    name: "Creator Plus",
    segment: "creator",
    status: "proposed_inactive",
    amountPaise: 79900,
    billing: "monthly",
    taxTreatment: "plus_applicable_gst",
    checkoutEnabled: false,
    notes: "Proposal only. Do not sell until included features and support costs are verified.",
  },
  {
    code: "STUDIO_MEMBERSHIP",
    name: "Studio",
    segment: "studio",
    status: "proposed_inactive",
    amountPaise: 299900,
    billing: "monthly",
    taxTreatment: "plus_applicable_gst",
    checkoutEnabled: false,
    notes: "Proposal only. DIT, storage and high-cost processing are excluded unless priced separately.",
  },
  {
    code: "BUYER_PRO",
    name: "Buyer Professional",
    segment: "buyer",
    status: "proposed_inactive",
    amountPaise: 499900,
    billing: "monthly",
    taxTreatment: "plus_applicable_gst",
    checkoutEnabled: false,
    notes: "Proposal only. Buyer discovery remains free during initial network growth.",
  },
  {
    code: "ENTERPRISE",
    name: "Enterprise",
    segment: "enterprise",
    status: "quote_only",
    amountPaise: null,
    billing: "custom",
    taxTreatment: "tax_to_be_confirmed",
    checkoutEnabled: false,
    notes: "Custom scope, onboarding, integration and service-level quote.",
  },
  {
    code: "FINISHED_FILM_INTAKE",
    name: "New Finished Film application",
    segment: "creator",
    status: "free_entry",
    amountPaise: 0,
    billing: "one_time",
    taxTreatment: "not_applicable",
    checkoutEnabled: false,
    notes: "Initial application only. QC, Legal, rights approval and publication are not included or guaranteed.",
  },
  {
    code: "DIT_STORAGE_QC_MASTERING",
    name: "DIT, storage, QC and mastering",
    segment: "service",
    status: "usage_quoted",
    amountPaise: null,
    billing: "usage",
    taxTreatment: "tax_to_be_confirmed",
    checkoutEnabled: false,
    notes: "Quote separately by runtime, volume, format, storage duration and actual delivery scope.",
  },
] as const satisfies readonly BridgePriceItem[];

export type BridgeRevenueStream =
  | "membership"
  | "curation"
  | "technical_services"
  | "licensing_commission"
  | "storage"
  | "dit";

export type BridgeLedgerEntry = {
  platform: "BRIDGE";
  stream: BridgeRevenueStream;
  amountPaise: number;
  currency: "INR";
};

export function getBridgePrice(code: string): BridgePriceItem | undefined {
  return BRIDGE_PRICING_CATALOG.find((item) => item.code === code);
}

/** Returns GST only when a Finance-approved rate is explicitly supplied. */
export function calculateBridgeTax(input: {
  taxableAmountPaise: number;
  gstRateBps?: number | null;
}) {
  const amount = Math.round(input.taxableAmountPaise);
  const rate = input.gstRateBps == null ? null : Math.round(input.gstRateBps);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("INVALID_TAXABLE_AMOUNT");
  if (rate !== null && (!Number.isSafeInteger(rate) || rate < 0 || rate > 10000)) {
    throw new Error("INVALID_GST_RATE");
  }
  const gstAmountPaise = rate === null ? null : Math.round((amount * rate) / 10000);
  if (gstAmountPaise !== null && !Number.isSafeInteger(gstAmountPaise)) {
    throw new Error("INVALID_GST_CALCULATION");
  }
  return {
    taxableAmountPaise: amount,
    gstRateBps: rate,
    gstAmountPaise,
    requiresFinanceTaxConfiguration: rate === null,
  };
}

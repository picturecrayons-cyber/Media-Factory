/**
 * Commercial capacities an independently verified Buyer organisation may hold.
 *
 * These values are descriptive deal context, NOT account types, RBAC roles,
 * permissions, mandates, rights grants, title access, or playback entitlements.
 */
export const BUYER_TYPES = [
  "theatrical_distributor",
  "sub_distributor",
  "ott_streaming_platform",
  "tv_satellite_broadcaster",
  "sales_agent",
  "aggregator",
  "airline_inflight",
  "institutional_educational",
] as const;

export type BuyerType = (typeof BUYER_TYPES)[number];

export const BUYER_TYPE_OPTIONS: ReadonlyArray<{
  value: BuyerType;
  label: string;
}> = [
  { value: "theatrical_distributor", label: "Theatrical Distributor" },
  { value: "sub_distributor", label: "Sub-distributor" },
  { value: "ott_streaming_platform", label: "OTT / Streaming Platform" },
  { value: "tv_satellite_broadcaster", label: "TV / Satellite Broadcaster" },
  { value: "sales_agent", label: "Sales Agent" },
  { value: "aggregator", label: "Aggregator" },
  { value: "airline_inflight", label: "Airline / In-flight" },
  { value: "institutional_educational", label: "Institutional / Educational" },
];

const BUYER_TYPE_SET: ReadonlySet<string> = new Set(BUYER_TYPES);

/** True only for a known commercial Buyer capacity. */
export function isBuyerType(value: unknown): value is BuyerType {
  return typeof value === "string" && BUYER_TYPE_SET.has(value);
}

/**
 * Validate and canonicalize a multi-select Buyer type value.
 * Returns null for malformed input or unknown values; never silently drops them.
 */
export function parseBuyerTypes(value: unknown): BuyerType[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every(isBuyerType)) return null;
  return [...new Set(value)].sort(
    (a, b) => BUYER_TYPES.indexOf(a) - BUYER_TYPES.indexOf(b),
  );
}

/**
 * Enforce that commercial Buyer capacities can only be attached to Buyer
 * accounts. This does not grant any permission or access.
 */
export function buyerTypesForAccount(
  accountType: string,
  value: unknown,
): BuyerType[] | null {
  const parsed = parseBuyerTypes(value);
  if (parsed === null) return null;
  if (accountType !== "buyer" && parsed.length > 0) return null;
  return parsed;
}

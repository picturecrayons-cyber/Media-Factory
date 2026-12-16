/**
 * Server-only commercial and publication policy helpers.
 * Do not import this module from React components or route UI.
 */
export function publicationIsActive(status: string | undefined, start: string | null, end: string | null, now = Date.now()) {
  return ["authorized", "live"].includes((status ?? "").toLowerCase())
    && Boolean(start && end)
    && new Date(start ?? "").getTime() <= now
    && new Date(end ?? "").getTime() > now;
}

export function validateLoopLicenseRequest(data: {
  territories: string[];
  windowStart: string;
  windowEnd: string;
}) {
  if (data.territories.length !== 1 || data.territories[0] !== "WORLDWIDE") {
    throw new Error("The approved digital distribution licence requires WORLDWIDE territory.");
  }
  if (new Date(data.windowEnd) <= new Date(data.windowStart) || new Date(data.windowEnd) <= new Date()) {
    throw new Error("The approved digital distribution licence requires a future, ordered term.");
  }
}

export function loopLicenseExclusivity() {
  return "NON_EXCLUSIVE" as const;
}

export function formatCommercialSummary(terms: { rightsOwnerSharePct?: number; distributorSharePct?: number } | null | undefined) {
  if (!terms || !Number.isFinite(Number(terms.rightsOwnerSharePct)) || !Number.isFinite(Number(terms.distributorSharePct))) return undefined;
  return `${Number(terms.rightsOwnerSharePct)}% rights holder / ${Number(terms.distributorSharePct)}% distributor`;
}

export function producerSharePaise(amount: number, sharePct: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isInteger(sharePct) || sharePct < 0 || sharePct > 100) {
    throw new Error("Invalid revenue calculation");
  }
  return Number((BigInt(amount) * BigInt(sharePct)) / 100n);
}

const DISTRIBUTION_READY = [
  "LICENSING_READY",
  "LIVE_FOR_BUYERS",
  "IN_NEGOTIATION",
  "LICENSED",
  "DELIVERED",
] as const;

export function marketplaceListingBlocker(status: string): string | null {
  if ((DISTRIBUTION_READY as readonly string[]).includes(status)) return null;
  return `Rights status (${status}) is not cleared. Marketplace listing starts only after the title is licensing-ready.`;
}

export function loopSublicenseWindow(effectiveAt: string | Date, expiresAt: string | Date) {
  const start = new Date(effectiveAt);
  const end = new Date(expiresAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new Error("The Bridge licence term is not a valid window.");
  }
  if (end.getTime() <= Date.now()) throw new Error("The Bridge licence term has expired.");
  return { windowStart: start.toISOString(), windowEnd: end.toISOString() };
}

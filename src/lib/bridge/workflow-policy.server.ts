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

export function producerSharePaise(amount: number, sharePct: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isInteger(sharePct) || sharePct < 0 || sharePct > 100) {
    throw new Error("Invalid revenue calculation");
  }
  return Number((BigInt(amount) * BigInt(sharePct)) / 100n);
}

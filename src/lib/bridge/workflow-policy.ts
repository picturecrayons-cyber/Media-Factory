import { z } from "zod";

export const loopLicenseInput = z
  .object({
    titleId: z.string().min(8),
    territories: z.array(z.string().trim().min(2).max(32)).min(1).max(250),
    languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
    agreementReference: z.string().trim().min(8).max(500),
    ownershipReference: z.string().trim().min(8).max(500),
    rightsOwnerSharePct: z.number().finite().min(0.01).max(99.99).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7),
    distributorSharePct: z.number().finite().min(0.01).max(99.99).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7),
  })
  .superRefine((v, ctx) => {
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The default digital licence is non-exclusive" });
    if (Math.round(v.rightsOwnerSharePct * 100) + Math.round(v.distributorSharePct * 100) !== 10000)
      ctx.addIssue({ code: "custom", message: "Title-specific revenue shares must total exactly 100%" });
    if (new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "License end must follow start" });
    
  });

export function publicationIsActive(
  status: string | undefined,
  start: string | null,
  end: string | null,
  now = Date.now(),
) {
  return (
    ["authorized", "live"].includes((status ?? "").toLowerCase()) &&
    Boolean(start && end) &&
    new Date(start ?? "").getTime() <= now &&
    new Date(end ?? "").getTime() > now
  );
}

export function isValidRevenueSplit(ownerSharePct: number, distributorSharePct: number) {
  return (
    Number.isFinite(ownerSharePct) &&
    Number.isFinite(distributorSharePct) &&
    ownerSharePct >= 0 && ownerSharePct <= 100 &&
    distributorSharePct >= 0 && distributorSharePct <= 100 &&
    Math.abs(ownerSharePct * 100 - Math.round(ownerSharePct * 100)) < 1e-7 &&
    Math.abs(distributorSharePct * 100 - Math.round(distributorSharePct * 100)) < 1e-7 &&
    Math.round(ownerSharePct * 100) + Math.round(distributorSharePct * 100) === 10000
  );
}

export function producerSharePaise(amount: number, sharePct: number) {
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    !Number.isFinite(sharePct) ||
    sharePct < 0 ||
    sharePct > 100 ||
    Math.abs(sharePct * 100 - Math.round(sharePct * 100)) >= 1e-7
  )
    throw new Error("Invalid revenue calculation");
  const shareBasisPoints = BigInt(Math.round(sharePct * 100));
  return Number((BigInt(amount) * shareBasisPoints) / 10000n);
}

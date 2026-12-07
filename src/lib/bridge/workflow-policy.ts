import { z } from "zod";

export const loopLicenseInput = z
  .object({
    titleId: z.string().min(8),
    territories: z.array(z.string().trim().min(2).max(32)).length(1),
    languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
    agreementReference: z.string().trim().min(8).max(500),
    ownershipReference: z.string().trim().min(8).max(500),
    rightsOwnerSharePct: z.literal(0),
    distributorSharePct: z.literal(100),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The default Loop distribution package currently requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The default digital licence is non-exclusive" });
    if (v.rightsOwnerSharePct !== 0 || v.distributorSharePct !== 100)
      ctx.addIssue({ code: "custom", message: "The default digital licence allocates 0% to the rights owner and 100% to the distributor" });
    const expectedEnd = new Date(v.windowStart);
    expectedEnd.setUTCFullYear(expectedEnd.getUTCFullYear() + 5);
    if (Math.abs(new Date(v.windowEnd).getTime() - expectedEnd.getTime()) > 24 * 60 * 60 * 1000)
      ctx.addIssue({ code: "custom", message: "The default digital licence term is five years" });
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

export function producerSharePaise(amount: number, sharePct: number) {
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    !Number.isInteger(sharePct) ||
    sharePct < 0 ||
    sharePct > 100
  )
    throw new Error("Invalid revenue calculation");
  return Number((BigInt(amount) * BigInt(sharePct)) / 100n);
}

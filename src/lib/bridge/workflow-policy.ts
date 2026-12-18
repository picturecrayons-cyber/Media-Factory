import { z } from "zod";

export const loopLicenseInput = z
  .object({
    titleId: z.string().min(8),
    territories: z.array(z.string().trim().min(2).max(32)).length(1),
    languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
    windowStart: z.string().datetime(),
    termType: z.enum(["FIXED_TERM", "PERPETUAL"]).default("FIXED_TERM"),
    windowEnd: z.string().datetime().nullable(),
    exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
    agreementReference: z.string().trim().min(8).max(500),
    ownershipReference: z.string().trim().min(8).max(500),
    rightsOwnerSharePct: z.literal(80),
    distributorSharePct: z.literal(20),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The default Loop distribution package currently requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The default digital licence is non-exclusive" });
    if (v.rightsOwnerSharePct !== 80 || v.distributorSharePct !== 20)
      ctx.addIssue({ code: "custom", message: "Jananam's approved TVOD licence allocates 80% to the rights holder and 20% to Loop" });
    if (v.termType === "FIXED_TERM" && !v.windowEnd)
      ctx.addIssue({ code: "custom", message: "A fixed-term licence requires an expiry date" });
    if (v.termType === "PERPETUAL" && v.windowEnd)
      ctx.addIssue({ code: "custom", message: "A perpetual licence must not have a scheduled expiry date" });
    if (v.termType === "FIXED_TERM" && v.windowEnd && new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "License end must follow start" });
    
  });

export function publicationIsActive(
  status: string | undefined,
  start: string | null,
  end: string | null,
  now = Date.now(),
  termType: "FIXED_TERM" | "PERPETUAL" = "FIXED_TERM",
) {
  if (!["authorized", "live"].includes((status ?? "").toLowerCase()) || !start) return false;
  const startTime = new Date(start).getTime();
  if (!Number.isFinite(startTime) || startTime > now) return false;
  if (termType === "PERPETUAL") return end === null;
  if (!end) return false;
  const endTime = new Date(end).getTime();
  return Number.isFinite(endTime) && endTime > now;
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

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
    rightsOwnerSharePct: z.number().finite().min(0).max(100),
    distributorSharePct: z.number().finite().min(0).max(100),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The controlled Loop distribution flow requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The controlled digital licence flow is non-exclusive only" });
    if (v.rightsOwnerSharePct + v.distributorSharePct !== 100)
      ctx.addIssue({ code: "custom", message: "Title-specific rights-holder and distributor shares must total exactly 100%" });
    if (v.termType === "FIXED_TERM" && !v.windowEnd)
      ctx.addIssue({ code: "custom", message: "A fixed-term licence requires an expiry date" });
    if (v.termType === "PERPETUAL" && v.windowEnd)
      ctx.addIssue({ code: "custom", message: "A perpetual licence must not have a scheduled expiry date" });
    if (v.termType === "FIXED_TERM" && v.windowEnd && new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "Licence end must follow start" });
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

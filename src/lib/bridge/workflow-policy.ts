import { z } from "zod";

export const loopLicenseInput = z
  .object({
    titleId: z.string().min(8),
    territories: z.array(z.string().trim().min(2).max(32)).length(1),
    languages: z.array(z.literal("Malayalam")).length(1),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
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

export function ownerAcceptanceMatchesRightsScope(input: {
  territories: string[];
  languages: string[];
  windowStart: string | Date | null;
  windowEnd: string | Date | null;
}, now = Date.now()): boolean {
  if (!Array.isArray(input.territories) || !Array.isArray(input.languages)) return false;
  const start = input.windowStart ? new Date(input.windowStart).getTime() : Number.NaN;
  const end = input.windowEnd ? new Date(input.windowEnd).getTime() : Number.NaN;
  return input.territories.length === 1 && input.territories[0] === "WORLDWIDE" &&
    input.languages.length === 1 && input.languages[0] === "Malayalam" &&
    Number.isFinite(start) && Number.isFinite(end) && end > start && end > now;
}

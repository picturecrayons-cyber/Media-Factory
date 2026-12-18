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
    rightsOwnerSharePct: z.number().finite().gt(0).max(100),
    distributorSharePct: z.number().finite().min(0).max(100),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The controlled Loop distribution flow requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The controlled digital licence flow is non-exclusive only" });
    if (v.rightsOwnerSharePct !== 50 || v.distributorSharePct !== 50)
      ctx.addIssue({ code: "custom", message: "The standard digital TVOD proposal is 50% rights-holder / 50% Crayons Loop" });
    if (v.termType !== "FIXED_TERM" || !v.windowEnd)
      ctx.addIssue({ code: "custom", message: "The standard digital TVOD proposal requires a fixed five-year term" });
    else if (!isExactFiveYearTerm(v.windowStart, v.windowEnd))
      ctx.addIssue({ code: "custom", message: "The standard digital TVOD proposal must run for exactly five calendar years" });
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


/** Compare UTC instants using a calendar-year anniversary (leap days clamp to month end). */
export function isExactFiveYearTerm(start: string | Date, end: string | Date): boolean {
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) return false;
  const expected = new Date(startDate.getTime());
  const month = expected.getUTCMonth();
  expected.setUTCFullYear(expected.getUTCFullYear() + 5);
  if (expected.getUTCMonth() !== month) expected.setUTCDate(0);
  return expected.getTime() === endDate.getTime();
}

/** New proposal rights must be bound to exactly the title's recorded original language. */
export function isOriginalLanguageOnly(titleLanguage: string | null | undefined, languages: string[]): boolean {
  if (!titleLanguage || languages.length !== 1 || typeof languages[0] !== "string") return false;
  return languages[0].trim().toLocaleLowerCase("en") === titleLanguage.trim().toLocaleLowerCase("en");
}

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
    rightsOwnerSharePct: z.literal(80),
    distributorSharePct: z.literal(20),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The default Loop distribution package currently requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The default digital licence is non-exclusive" });
    if (v.rightsOwnerSharePct !== 80 || v.distributorSharePct !== 20)
      ctx.addIssue({ code: "custom", message: "The approved non-exclusive TVOD licence allocates 80% to the rights holder and 20% to Loop" });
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


export const JANANAM_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";
export const JANANAM_TVOD_AGREEMENT_VERSION = "jananam-digital-nonexclusive-tvod-80-20-v1";

export type TitleCommercialTerms = {
  rightsOwnerSharePct?: number;
  distributorSharePct?: number;
  exploitationModel?: string;
  agreementVersion?: string;
} | null | undefined;

/** Validate the actual title's recorded agreement; Jananam's 80:20 terms never leak to other titles. */
export function isTitleCommercialTermsValid(titleId: string, terms: TitleCommercialTerms): boolean {
  const ownerShare = terms?.rightsOwnerSharePct;
  const distributorShare = terms?.distributorSharePct;
  const sharesAreComplete =
    typeof ownerShare === "number" &&
    Number.isFinite(ownerShare) &&
    ownerShare >= 0 &&
    typeof distributorShare === "number" &&
    Number.isFinite(distributorShare) &&
    distributorShare >= 0 &&
    ownerShare + distributorShare === 100;

  if (!terms || !sharesAreComplete || terms.exploitationModel !== "TVOD" || !terms.agreementVersion) {
    return false;
  }

  return titleId !== JANANAM_TITLE_ID ||
    (ownerShare === 80 &&
      distributorShare === 20 &&
      terms.agreementVersion === JANANAM_TVOD_AGREEMENT_VERSION);
}

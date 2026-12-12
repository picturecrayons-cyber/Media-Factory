import { z } from "zod";

export const JANANAM_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";
export const JANANAM_TVOD_AGREEMENT_VERSION = "jananam-digital-nonexclusive-tvod-80-20-v1";

export type CommercialTerms = {
  rightsOwnerSharePct?: number;
  distributorSharePct?: number;
  exploitationModel?: string;
  agreementVersion?: string;
};

/** Commercial terms are read from the exact title's approved rights-grant snapshot. */
export function commercialTermsAreValidForTitle(
  titleId: string,
  value: unknown,
  exploitationModels: string[],
): value is CommercialTerms {
  if (!value || typeof value !== "object") return false;
  const terms = value as CommercialTerms;
  const owner = terms.rightsOwnerSharePct;
  const distributor = terms.distributorSharePct;
  if (!Number.isInteger(owner) || !Number.isInteger(distributor) ||
      (owner as number) < 0 || (distributor as number) < 0 ||
      (owner as number) + (distributor as number) !== 100) return false;
  if (typeof terms.agreementVersion !== "string" || !terms.agreementVersion.trim()) return false;
  if (exploitationModels.length !== 1 || terms.exploitationModel !== exploitationModels[0]) return false;
  if (titleId === JANANAM_TITLE_ID) {
    return owner === 80 && distributor === 20 &&
      terms.exploitationModel === "TVOD" &&
      terms.agreementVersion === JANANAM_TVOD_AGREEMENT_VERSION;
  }
  // Jananam's agreement identifier must never be reused as another title's evidence.
  return terms.agreementVersion !== JANANAM_TVOD_AGREEMENT_VERSION;
}

export function commercialTermsBlockerForTitle(titleId: string, valid: boolean) {
  if (valid) return null;
  return titleId === JANANAM_TITLE_ID
    ? "Jananam's approved 80:20 TVOD agreement must match this title's active rights grant."
    : "This title's approved commercial terms must match its active rights grant and exploitation model.";
}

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
    rightsOwnerSharePct: z.number().int().min(0).max(100),
    distributorSharePct: z.number().int().min(0).max(100),
    agreementVersion: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The default Loop distribution package currently requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The default digital licence is non-exclusive" });
    if (v.rightsOwnerSharePct + v.distributorSharePct !== 100)
      ctx.addIssue({ code: "custom", message: "Rights-holder and distributor shares must total 100%" });
    if (v.titleId === JANANAM_TITLE_ID &&
        (v.rightsOwnerSharePct !== 80 || v.distributorSharePct !== 20 ||
         v.agreementVersion !== JANANAM_TVOD_AGREEMENT_VERSION))
      ctx.addIssue({ code: "custom", message: "Jananam's approved TVOD agreement requires its title-specific 80:20 terms and agreement version" });
    if (v.titleId !== JANANAM_TITLE_ID && v.agreementVersion === JANANAM_TVOD_AGREEMENT_VERSION)
      ctx.addIssue({ code: "custom", message: "Jananam's agreement version cannot be reused for another title" });
    if (new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "License end must follow start" });
  });

export function publicationIsActive(status: string | undefined, start: string | null, end: string | null, now = Date.now()) {
  return ["authorized", "live"].includes((status ?? "").toLowerCase()) && Boolean(start && end) &&
    new Date(start ?? "").getTime() <= now && new Date(end ?? "").getTime() > now;
}

export function producerSharePaise(amount: number, sharePct: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isInteger(sharePct) || sharePct < 0 || sharePct > 100)
    throw new Error("Invalid revenue calculation");
  return Number((BigInt(amount) * BigInt(sharePct)) / 100n);
}

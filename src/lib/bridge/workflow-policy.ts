import { z } from "zod";

export const JANANAM_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";
export const JANANAM_AGREEMENT_VERSION = "jananam-digital-nonexclusive-tvod-80-20-v1";
export const SUPPORTED_LOOP_EXPLOITATION_MODELS = ["SVOD", "TVOD", "AVOD", "FREE", "PROMOTIONAL"] as const;

export const loopLicenseInput = z
  .object({
    titleId: z.string().min(8),
    territories: z.array(z.string().trim().min(2).max(32)).min(1).max(50),
    languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    exclusivity: z.enum(["EXCLUSIVE", "NON_EXCLUSIVE"]),
    agreementReference: z.string().trim().min(8).max(500),
    ownershipReference: z.string().trim().min(8).max(500),
    rightsOwnerSharePct: z.number().finite().min(0).max(100),
    distributorSharePct: z.number().finite().min(0).max(100),
    exploitationModel: z.enum(SUPPORTED_LOOP_EXPLOITATION_MODELS),
    agreementVersion: z.string().trim().min(8).max(128),
  })
  .superRefine((v, ctx) => {
    if (Math.abs(v.rightsOwnerSharePct + v.distributorSharePct - 100) >= 0.0001)
      ctx.addIssue({ code: "custom", path: ["distributorSharePct"], message: "Rights-holder and distributor shares must total 100%" });
    if (new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", path: ["windowEnd"], message: "License end must follow start" });

    if (v.titleId === JANANAM_TITLE_ID) {
      if (v.territories.length !== 1 || v.territories[0] !== "WORLDWIDE")
        ctx.addIssue({ code: "custom", path: ["territories"], message: "Jananam's approved Loop grant is WORLDWIDE" });
      if (v.languages.length !== 1 || v.languages[0] !== "Malayalam")
        ctx.addIssue({ code: "custom", path: ["languages"], message: "Jananam's approved Loop grant is Malayalam" });
      if (v.exclusivity !== "NON_EXCLUSIVE")
        ctx.addIssue({ code: "custom", path: ["exclusivity"], message: "Jananam's approved digital licence is non-exclusive" });
      if (v.rightsOwnerSharePct !== 80 || v.distributorSharePct !== 20)
        ctx.addIssue({ code: "custom", path: ["rightsOwnerSharePct"], message: "Jananam's approved TVOD licence allocates 80% to the rights holder and 20% to Loop" });
      if (v.exploitationModel !== "TVOD")
        ctx.addIssue({ code: "custom", path: ["exploitationModel"], message: "Jananam's approved Loop exploitation model is TVOD" });
      if (v.agreementVersion !== JANANAM_AGREEMENT_VERSION)
        ctx.addIssue({ code: "custom", path: ["agreementVersion"], message: "Jananam requires its exact approved agreement version" });
    }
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

export function ownerAcceptanceMatchesRightsScope(
  input: {
    territories: string[];
    languages: string[];
    windowStart: string | Date | null;
    windowEnd: string | Date | null;
  },
  now = Date.now(),
  titleId?: string,
): boolean {
  if (
    !Array.isArray(input.territories) || input.territories.length === 0 ||
    !Array.isArray(input.languages) || input.languages.length === 0 ||
    input.territories.some((value) => typeof value !== "string" || !value.trim()) ||
    input.languages.some((value) => typeof value !== "string" || !value.trim())
  ) return false;

  const start = input.windowStart ? new Date(input.windowStart).getTime() : Number.NaN;
  const end = input.windowEnd ? new Date(input.windowEnd).getTime() : Number.NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end <= now) return false;

  if (titleId === JANANAM_TITLE_ID) {
    return input.territories.length === 1 && input.territories[0] === "WORLDWIDE" &&
      input.languages.length === 1 && input.languages[0] === "Malayalam";
  }
  return true;
}

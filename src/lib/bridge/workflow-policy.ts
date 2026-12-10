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
    rightsOwnerSharePct: z.number().int().min(0).max(100).default(50),
    bridgePoolSharePct: z.number().int().min(0).max(100).default(50),
    bridgeShareOfBridgePoolPct: z.number().int().min(0).max(100).default(80),
    loopShareOfBridgePoolPct: z.number().int().min(0).max(100).default(20),
    exploitationModel: z.string().trim().min(2).max(80),
    netReceiptsDefinition: z.string().trim().min(20).max(2000),
    agreementVersion: z.string().trim().min(8).max(120),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "The default Loop distribution package currently requires WORLDWIDE territory" });
    if (v.exclusivity !== "NON_EXCLUSIVE")
      ctx.addIssue({ code: "custom", message: "The default digital licence is non-exclusive" });
    if (v.rightsOwnerSharePct + v.bridgePoolSharePct !== 100)
      ctx.addIssue({ code: "custom", message: "Rights owner and Bridge pool shares must total exactly 100%" });
    if (v.bridgeShareOfBridgePoolPct + v.loopShareOfBridgePoolPct !== 100)
      ctx.addIssue({ code: "custom", message: "Crayons Bridge and Loop must split the Bridge pool to exactly 100%" });
    const bridge = v.bridgePoolSharePct * v.bridgeShareOfBridgePoolPct / 100;
    const loop = v.bridgePoolSharePct * v.loopShareOfBridgePoolPct / 100;
    if (!Number.isInteger(bridge) || !Number.isInteger(loop))
      ctx.addIssue({ code: "custom", message: "Effective revenue waterfall shares must be whole percentages" });
    if (new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "License end must follow start" });
    
  });


/**
 * Legacy Jananam-specific TVOD contract retained for its existing rights package.
 * New finished-film submissions must use loopLicenseInput and the General Default
 * Rights Template; this validator is never applied to new title submissions.
 */
export const jananamLegacyLicenseInput = z
  .object({
    titleId: z.literal("cb8c141dc72d727a53a4f35d8851e100"),
    territories: z.array(z.string().trim().min(2).max(32)).length(1),
    languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    exclusivity: z.literal("NON_EXCLUSIVE"),
    agreementReference: z.string().trim().min(8).max(500),
    ownershipReference: z.string().trim().min(8).max(500),
    rightsOwnerSharePct: z.literal(80),
    distributorSharePct: z.literal(20),
    exploitationModel: z.literal("TVOD").optional(),
    agreementVersion: z.literal("jananam-digital-nonexclusive-tvod-80-20-v1").optional(),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "Jananam's legacy TVOD grant requires WORLDWIDE territory" });
    if (new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "Jananam's legacy TVOD licence end must follow start" });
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

import { z } from "zod";

export const JANANAM_TVOD_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";

export function requiresJananamTvodTerms(titleId: string) {
  return titleId === JANANAM_TVOD_TITLE_ID;
}

export function assertPublicationCanReauthorize(
  status: string | null | undefined,
  revokedAt: string | Date | null | undefined,
) {
  if (revokedAt || (status ?? "").toUpperCase() === "REVOKED") {
    throw new Error("A revoked Loop authorization cannot be reactivated by changing its publication window. A separate, independently approved authorization is required.");
  }
}

export function effectiveDistributionStatus(
  status: string | null | undefined,
  revokedAt: string | Date | null | undefined,
  windowEnd: string | Date | null | undefined,
  now = Date.now(),
) {
  if (revokedAt || (status ?? "").toUpperCase() === "REVOKED") return "REVOKED";
  const normalized = (status ?? "").toUpperCase() || "PENDING";
  if (
    ["AUTHORIZED", "LIVE"].includes(normalized) &&
    windowEnd &&
    new Date(windowEnd instanceof Date ? windowEnd.getTime() : windowEnd).getTime() <= now
  ) return "EXPIRED";
  return normalized;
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

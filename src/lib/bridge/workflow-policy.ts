import { z } from "zod";

export const loopLicenseInput = z
  .object({
    titleId: z.string().min(8),
    territories: z.array(z.string().trim().min(2).max(32)).length(1),
    languages: z.array(z.string().trim().min(2).max(40)).min(1).max(20),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    exclusivity: z.literal("NON_EXCLUSIVE"),
    agreementReference: z.string().trim().min(8).max(500),
    ownershipReference: z.string().trim().min(8).max(500),
    rightsOwnerSharePct: z.number().int().min(0).max(100),
    distributorSharePct: z.number().int().min(0).max(100),
  })
  .superRefine((v, ctx) => {
    if (v.territories[0] !== "WORLDWIDE")
      ctx.addIssue({ code: "custom", message: "Loop currently supports WORLDWIDE TVOD only" });
    if (new Date(v.windowEnd) <= new Date(v.windowStart))
      ctx.addIssue({ code: "custom", message: "License end must follow start" });
    if (v.rightsOwnerSharePct + v.distributorSharePct !== 100)
      ctx.addIssue({ code: "custom", message: "Revenue shares must total 100%" });
  });

export function validateLoopLicenseWindow(
  start: string,
  end: string,
): string | null {
  if (!start || !end) return "Enter both license start and end dates.";
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) {
    return "Enter valid license start and end dates.";
  }
  if (endDate <= startDate) return "License end must be after the start date.";
  return null;
}


export function toLocalDateTimeInput(value: string | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

export function formatLicenseDate(
  value: string | Date | null | undefined,
  locale = "en-IN",
): string {
  if (value === null || value === undefined || value === "") return "Dates missing";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "Invalid date — legacy record";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export type LoopLicenseReviewGrant = {
  territories?: string[] | null;
  languages?: string[] | null;
  media?: string[] | null;
  window_start?: string | Date | null;
  window_end?: string | Date | null;
  exclusivity?: string | null;
  evidence?: Array<{
    agreementReference?: string;
    ownershipReference?: string;
    sublicensing?: "ALLOWED" | "PROHIBITED" | "NEGOTIABLE";
    promotionalRights?: "INCLUDED" | "LIMITED" | "EXCLUDED";
    commercialTerms?: {
      rightsOwnerSharePct?: number;
      distributorSharePct?: number;
    };
  }> | null;
};

export function loopLicenseReviewBlockers(
  grant: LoopLicenseReviewGrant,
  now = Date.now(),
): string[] {
  const blockers: string[] = [];
  if (grant.territories?.length !== 1 || grant.territories[0] !== "WORLDWIDE")
    blockers.push("WORLDWIDE territory is required.");
  if (!grant.languages?.length)
    blockers.push("At least one licensed language is required.");
  if (!grant.media?.includes("CRAYONS_LOOP") || !grant.media?.includes("TVOD"))
    blockers.push("Crayons LOOP TVOD media scope is missing.");
  if (grant.exclusivity !== "NON_EXCLUSIVE")
    blockers.push("NON-EXCLUSIVE terms must be recorded.");

  const timestamp = (value: string | Date | null | undefined) =>
    value instanceof Date ? value.getTime() : value ? new Date(value).getTime() : Number.NaN;
  const start = timestamp(grant.window_start);
  const end = timestamp(grant.window_end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    blockers.push("License start and end dates are required.");
  } else {
    if (end <= start) blockers.push("License end must be after the start date.");
    if (end <= now) blockers.push("License window must end in the future.");
  }

  const evidence = grant.evidence?.find((item) =>
    Boolean(item.agreementReference || item.ownershipReference || item.commercialTerms),
  );
  if ((evidence?.agreementReference?.trim().length ?? 0) < 8)
    blockers.push("Agreement reference must contain at least 8 characters.");
  if ((evidence?.ownershipReference?.trim().length ?? 0) < 8)
    blockers.push("Ownership evidence reference must contain at least 8 characters.");

  if (!["ALLOWED", "PROHIBITED", "NEGOTIABLE"].includes(evidence?.sublicensing ?? ""))
    blockers.push("A sublicensing position must be recorded.");
  if (!["INCLUDED", "LIMITED", "EXCLUDED"].includes(evidence?.promotionalRights ?? ""))
    blockers.push("A promotional-rights position must be recorded.");

  const ownerShare = evidence?.commercialTerms?.rightsOwnerSharePct;
  const distributorShare = evidence?.commercialTerms?.distributorSharePct;
  if (
    !Number.isInteger(ownerShare) ||
    !Number.isInteger(distributorShare) ||
    ownerShare! < 0 ||
    ownerShare! > 100 ||
    distributorShare! < 0 ||
    distributorShare! > 100 ||
    ownerShare! + distributorShare! !== 100
  ) {
    blockers.push("Recorded revenue shares must be whole percentages that total 100%.");
  }
  return blockers;
}

export type TitleLegalEvidenceRecord = { evidence_type: string; upload_status: string; review_status: string; id: string };
export function titleLegalEvidenceBlockers(records: TitleLegalEvidenceRecord[]): string[] {
  const accepted = records.filter((record) => record.upload_status === "VERIFIED" && record.review_status === "ACCEPTED");
  const types = new Set(accepted.map((record) => record.evidence_type));
  const blockers: string[] = [];
  if (!types.has("DISTRIBUTION_AGREEMENT") && !types.has("RIGHTS_AGREEMENT"))
    blockers.push("A verified and Legal-accepted signed distribution/rights agreement is required.");
  if (!types.has("CHAIN_OF_TITLE") && !types.has("AUTHORIZATION_LETTER"))
    blockers.push("A verified and Legal-accepted chain-of-title or authorization letter is required.");
  return blockers;
}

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

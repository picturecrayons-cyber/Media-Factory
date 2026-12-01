import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { canAccessAdminWorkstations } from "@/lib/bridge/rbac";
import { writeAudit } from "@/lib/bridge/audit";
import { assertNotDevUser } from "@/lib/bridge/guards";

const VERIFICATION_STATUSES = ["UNVERIFIED", "RESEARCHING", "VERIFIED", "REJECTED"] as const;
const PROSPECT_STATUSES = ["IMPORTED", "RESEARCHING", "CONTACTED", "APPLIED", "ACTIVE", "INACTIVE", "REJECTED"] as const;
const listInput = z.object({
  search: z.string().max(160).default(""),
  verificationStatus: z.enum(["ALL", ...VERIFICATION_STATUSES]).default("ALL"),
  prospectStatus: z.enum(["ALL", ...PROSPECT_STATUSES]).default("ALL"),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(10000).default(0),
});
type BuyerProspectRow = {
  id: string;
  name: string;
  source_description: string | null;
  source_categories: string[];
  source_additional_category_count: number;
  official_website: string | null;
  headquarters_country: string | null;
  buyer_type: string | null;
  territories: string[];
  preferred_languages: string[];
  licensing_models: string[];
  public_contact_email: string | null;
  public_contact_url: string | null;
  verification_status: (typeof VERIFICATION_STATUSES)[number];
  prospect_status: (typeof PROSPECT_STATUSES)[number];
  verification_notes: string | null;
  source_reference: string | null;
  updated_at: string;
};
type BuyerProspectListResult = { prospects: BuyerProspectRow[]; total: number };

async function requireBuyerNetworkAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canAccessAdminWorkstations(actor) || !["admin", "super_admin"].includes(actor.internalRole ?? "")) {
    throw new Error("Forbidden");
  }
  return actor;
}

export const listBuyerNetworkProspects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(listInput)
  .handler(async ({ context, data }): Promise<BuyerProspectListResult> => {
    await requireBuyerNetworkAdmin(context.userId);
    const sql = await getSql();
    const q = data.search.trim();
    const rows = await sql<BuyerProspectRow>`
      select id, name, source_description, source_categories, source_additional_category_count,
        official_website, headquarters_country, buyer_type, territories, preferred_languages,
        licensing_models, public_contact_email, public_contact_url, verification_status,
        prospect_status, verification_notes, source_reference, updated_at
      from public.bridge_buyer_prospects
      where (
        ${q} = '' or name ilike ${'%' + q + '%'}
        or source_description ilike ${'%' + q + '%'}
        or exists (select 1 from unnest(source_categories) c where c ilike ${'%' + q + '%'})
      )
      and (${data.verificationStatus} = 'ALL' or verification_status = ${data.verificationStatus})
      and (${data.prospectStatus} = 'ALL' or prospect_status = ${data.prospectStatus})
      order by name_normalized asc
      limit ${data.limit} offset ${data.offset}
    `;
    const count = await sql<{ total: string }>`
      select count(*)::text as total from public.bridge_buyer_prospects
      where (
        ${q} = '' or name ilike ${'%' + q + '%'}
        or source_description ilike ${'%' + q + '%'}
        or exists (select 1 from unnest(source_categories) c where c ilike ${'%' + q + '%'})
      )
      and (${data.verificationStatus} = 'ALL' or verification_status = ${data.verificationStatus})
      and (${data.prospectStatus} = 'ALL' or prospect_status = ${data.prospectStatus})
    `;
    return { prospects: rows, total: Number(count[0]?.total ?? 0) };
  });

const updateInput = z.object({
  id: z.string().uuid(),
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  prospectStatus: z.enum(PROSPECT_STATUSES),
  verificationNotes: z.string().max(8000).nullable().optional(),
  verificationEvidenceUrl: z.string().url().max(2048).refine((v) => isValidHttpUrl(v), "Invalid evidence URL").nullable().optional(),
  officialWebsite: z.string().max(2048).refine((v) => !v || isValidHttpUrl(v), "Invalid website URL").nullable().optional(),
  headquartersCountry: z.string().max(120).nullable().optional(),
  buyerType: z.string().max(120).nullable().optional(),
  territories: z.array(z.string().min(1).max(120)).max(100).default([]),
  preferredLanguages: z.array(z.string().min(1).max(80)).max(100).default([]),
  licensingModels: z.array(z.string().min(1).max(120)).max(100).default([]),
  publicContactEmail: z.string().email().max(320).nullable().or(z.literal("")).optional(),
  publicContactUrl: z.string().max(2048).refine((v) => !v || isValidHttpUrl(v), "Invalid contact URL").nullable().optional(),
});
function isValidHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export const updateBuyerNetworkProspect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateInput)
  .handler(async ({ context, data }) => {
    const actor = await requireBuyerNetworkAdmin(context.userId);
    if (data.verificationStatus === "VERIFIED" && !data.verificationEvidenceUrl) {
      throw new Error("A verification evidence URL is required before marking a prospect VERIFIED");
    }
    const sql = await getSql();
    const changedFields = [
      "verification_status", "prospect_status", "verification_notes", "official_website",
      "headquarters_country", "buyer_type", "territories", "preferred_languages",
      "licensing_models", "public_contact_email", "public_contact_url",
      ...(data.verificationEvidenceUrl ? ["verification_evidence_url"] : []),
    ];
    const prospect = await sql.transaction(async (tx) => {
      const updated = await tx<{ id: string; name: string; verification_status: string; prospect_status: string }>`
        update public.bridge_buyer_prospects
        set verification_status = ${data.verificationStatus},
            prospect_status = ${data.prospectStatus},
            verification_notes = ${data.verificationNotes ?? null},
            verification_evidence_url = coalesce(${data.verificationEvidenceUrl ?? null}, verification_evidence_url),
            verified_by_user_id = case when ${data.verificationStatus} = 'VERIFIED' then ${actor.userId} else verified_by_user_id end,
            official_website = ${data.officialWebsite || null},
            headquarters_country = ${data.headquartersCountry || null},
            buyer_type = ${data.buyerType || null},
            territories = ${data.territories},
            preferred_languages = ${data.preferredLanguages},
            licensing_models = ${data.licensingModels},
            public_contact_email = ${data.publicContactEmail || null},
            public_contact_url = ${data.publicContactUrl || null},
            source_verified_at = case
              when ${data.verificationStatus} = 'VERIFIED' then coalesce(source_verified_at, now())
              else source_verified_at
            end,
            updated_at = now()
        where id = ${data.id}::uuid
        returning id, name, verification_status, prospect_status
      `;
      if (!updated[0]) throw new Error("Buyer prospect not found");
      await writeAudit({
        actorUserId: actor.userId,
        action: "buyer_prospect.status_updated",
        entityType: "bridge_buyer_prospect",
        entityId: data.id,
        metadata: {
          verificationStatus: data.verificationStatus,
          prospectStatus: data.prospectStatus,
          changedFields,
          verificationEvidenceProvided: Boolean(data.verificationEvidenceUrl),
        },
      }, tx);
      return updated[0];
    });
    return { ok: true, prospect };
  });

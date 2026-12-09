import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { canAccessAdminWorkstations } from "@/lib/bridge/rbac";
import { writeAudit } from "@/lib/bridge/audit";
import { assertNotDevUser } from "@/lib/bridge/guards";

async function requireBuyerNetworkAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canAccessAdminWorkstations(actor) || !["admin", "super_admin"].includes(actor.internalRole ?? "")) {
    throw new Error("Forbidden");
  }
  return actor;
}

const verificationStates = ["UNVERIFIED", "RESEARCHING", "VERIFIED", "REJECTED"] as const;
const prospectStates = ["IMPORTED", "RESEARCHING", "CONTACTED", "APPLIED", "ACTIVE", "INACTIVE", "REJECTED"] as const;
const verificationFilterStates = ["ALL", ...verificationStates] as const;
const prospectFilterStates = ["ALL", ...prospectStates] as const;

const listInput = z.object({
  search: z.string().max(160).default(""),
  verificationStatus: z.enum(verificationFilterStates).default("ALL"),
  prospectStatus: z.enum(prospectFilterStates).default("ALL"),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(10000).default(0),
});

export const listBuyerNetworkProspects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(listInput)
  .handler(async ({ context, data }) => {
    await requireBuyerNetworkAdmin(context.userId);
    const sql = await getSql();
    const q = data.search.trim();
    const rows = await sql<Record<string, unknown>>`
      select p.id,p.name,p.source_description,p.source_categories,p.source_additional_category_count,
        p.source_name,p.source_reference,p.official_website,p.headquarters_country,p.buyer_type,p.buyer_class,
        p.territories,p.preferred_languages,p.licensing_models,p.public_contact_email,p.public_contact_url,
        p.verification_status,p.prospect_status,p.verification_notes,p.verification_evidence_url,
        p.verified_by_user_id,p.source_verified_at,p.is_test_fixture,p.updated_at,
        coalesce((
          select json_agg(json_build_object(
            'code',a.buyer_type_code,'label',c.label,'is_primary',a.is_primary,
            'classification_status',a.classification_status,'notes',a.notes
          ) order by a.is_primary desc,c.sort_order,c.label)
          from bridge_private.buyer_prospect_type_assignments a
          join bridge_private.buyer_type_catalog c on c.code=a.buyer_type_code
          where a.prospect_id=p.id and a.classification_status <> 'REJECTED'
        ), '[]'::json) as buyer_type_assignments,
        coalesce((
          select json_agg(json_build_object(
            'code',a.buyer_class_code,'label',c.label,'is_primary',a.is_primary,
            'classification_status',a.classification_status,'notes',a.notes
          ) order by a.is_primary desc,c.sort_order,c.label)
          from bridge_private.buyer_prospect_class_assignments a
          join bridge_private.buyer_class_catalog c on c.code=a.buyer_class_code
          where a.prospect_id=p.id and a.classification_status <> 'REJECTED'
        ), '[]'::json) as buyer_class_assignments
      from public.bridge_buyer_prospects p
      where (
        ${q} = '' or p.name ilike ${'%' + q + '%'}
        or p.source_description ilike ${'%' + q + '%'}
        or exists (select 1 from unnest(p.source_categories) c where c ilike ${'%' + q + '%'})
      )
      and (${data.verificationStatus}='ALL' or p.verification_status=${data.verificationStatus})
      and (${data.prospectStatus}='ALL' or p.prospect_status=${data.prospectStatus})
      order by p.name_normalized asc nulls last,p.name asc
      limit ${data.limit} offset ${data.offset}
    `;
    const count = await sql<{ total: string }>`
      select count(*)::text as total from public.bridge_buyer_prospects p
      where (
        ${q} = '' or p.name ilike ${'%' + q + '%'}
        or p.source_description ilike ${'%' + q + '%'}
        or exists (select 1 from unnest(p.source_categories) c where c ilike ${'%' + q + '%'})
      )
      and (${data.verificationStatus}='ALL' or p.verification_status=${data.verificationStatus})
      and (${data.prospectStatus}='ALL' or p.prospect_status=${data.prospectStatus})
    `;
    return JSON.parse(JSON.stringify({ prospects: rows, total: Number(count[0]?.total ?? 0) }));
  });

export const listBuyerClassificationCatalogs = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireBuyerNetworkAdmin(context.userId);
    const sql = await getSql();
    const [types, classes] = await Promise.all([
      sql`select code,label,description,sort_order from bridge_private.buyer_type_catalog where is_active=true order by sort_order,label`,
      sql`select code,label,description,sort_order from bridge_private.buyer_class_catalog where is_active=true order by sort_order,label`,
    ]);
    return JSON.parse(JSON.stringify({ buyerTypes: types, buyerClasses: classes }));
  });

const classificationInput = z.object({
  prospectId: z.string().uuid(),
  buyerTypeCodes: z.array(z.string().min(1).max(80)).max(8).default([]),
  primaryBuyerTypeCode: z.string().min(1).max(80).nullable().optional(),
  buyerClassCode: z.string().min(1).max(80).nullable().optional(),
  classificationStatus: z.enum(["PROPOSED", "VERIFIED", "REJECTED"]).default("PROPOSED"),
  notes: z.string().max(2000).optional(),
});

export const saveBuyerProspectClassification = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(classificationInput)
  .handler(async ({ context, data }) => {
    const actor = await requireBuyerNetworkAdmin(context.userId);
    const codes = [...new Set(data.buyerTypeCodes)];
    const primary = data.primaryBuyerTypeCode ?? null;
    const classCode = data.buyerClassCode ?? null;
    if ((codes.length === 0 && primary !== null) || (codes.length > 0 && (!primary || !codes.includes(primary)))) {
      throw new Error("Choose one primary Buyer Type from the selected types");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const prospect = await tx<{ id: string; name: string }>`select id,name from public.bridge_buyer_prospects where id=${data.prospectId}::uuid for update`;
      if (!prospect[0]) throw new Error("Buyer prospect not found");

      if (codes.length) {
        const validTypes = await tx<{ code: string }>`select code from bridge_private.buyer_type_catalog where code=any(${codes}::text[]) and is_active=true`;
        if (validTypes.length !== codes.length) throw new Error("One or more Buyer Types are unavailable");
      }
      if (classCode) {
        const validClass = await tx<{ code: string }>`select code from bridge_private.buyer_class_catalog where code=${classCode} and is_active=true limit 1`;
        if (!validClass[0]) throw new Error("Selected Buyer Class is unavailable");
      }

      await tx`
        update bridge_private.buyer_prospect_type_assignments
        set is_primary=false,classification_status='REJECTED',updated_at=now()
        where prospect_id=${data.prospectId}::uuid and not (buyer_type_code=any(${codes}::text[]))
      `;
      for (const code of codes) {
        await tx`
          insert into bridge_private.buyer_prospect_type_assignments
            (prospect_id,buyer_type_code,is_primary,classification_status,notes)
          values (${data.prospectId}::uuid,${code},${code===primary},${data.classificationStatus},${data.notes??null})
          on conflict (prospect_id,buyer_type_code) do update set
            is_primary=excluded.is_primary,classification_status=excluded.classification_status,
            notes=excluded.notes,updated_at=now()
        `;
      }

      await tx`
        update bridge_private.buyer_prospect_class_assignments
        set is_primary=false,classification_status='REJECTED',updated_at=now()
        where prospect_id=${data.prospectId}::uuid and (${classCode}::text is null or buyer_class_code<>${classCode})
      `;
      if (classCode) {
        await tx`
          insert into bridge_private.buyer_prospect_class_assignments
            (prospect_id,buyer_class_code,is_primary,classification_status,notes)
          values (${data.prospectId}::uuid,${classCode},true,${data.classificationStatus},${data.notes??null})
          on conflict (prospect_id,buyer_class_code) do update set
            is_primary=true,classification_status=excluded.classification_status,
            notes=excluded.notes,updated_at=now()
        `;
      }

      await tx`
        update public.bridge_buyer_prospects
        set buyer_type=case when ${data.classificationStatus}='REJECTED' then null else (select label from bridge_private.buyer_type_catalog where code=${primary}) end,
            buyer_class=case when ${data.classificationStatus}='REJECTED' then null else (select label from bridge_private.buyer_class_catalog where code=${classCode}) end,
            updated_at=now()
        where id=${data.prospectId}::uuid
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "buyer_prospect.classification_saved",
        entityType: "bridge_buyer_prospect",
        entityId: data.prospectId,
        metadata: { buyerTypeCodes: codes, primaryBuyerTypeCode: primary, buyerClassCode: classCode, classificationStatus: data.classificationStatus },
      }, tx);
      return { ok: true };
    });
  });

const updateInput = z.object({
  id: z.string().uuid(),
  verificationStatus: z.enum(verificationStates),
  prospectStatus: z.enum(prospectStates),
  verificationNotes: z.string().max(8000).nullable().optional(),
  verificationEvidenceUrl: z.string().url().max(2048).optional(),
});

export const updateBuyerNetworkProspect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateInput)
  .handler(async ({ context, data }) => {
    const actor = await requireBuyerNetworkAdmin(context.userId);
    if (data.verificationStatus === "VERIFIED" && !data.verificationEvidenceUrl) {
      throw new Error("A verification evidence URL is required before marking a prospect VERIFIED");
    }
    const sql = await getSql();
    const result = await sql<{ id: string; name: string; verification_status: string; prospect_status: string }>`
      update public.bridge_buyer_prospects
      set verification_status=${data.verificationStatus},
          prospect_status=${data.prospectStatus},
          verification_notes=${data.verificationNotes ?? null},
          verification_evidence_url=case when ${data.verificationEvidenceUrl ?? null}::text is not null then ${data.verificationEvidenceUrl ?? null} else verification_evidence_url end,
          verified_by_user_id=case when ${data.verificationStatus}='VERIFIED' then ${actor.userId} else verified_by_user_id end,
          source_verified_at=case when ${data.verificationStatus}='VERIFIED' then now() else source_verified_at end,
          updated_at=now()
      where id=${data.id}::uuid
      returning id,name,verification_status,prospect_status
    `;
    if (!result[0]) throw new Error("Buyer prospect not found");
    await writeAudit({
      actorUserId: actor.userId,
      action: "buyer_prospect.status_updated",
      entityType: "bridge_buyer_prospect",
      entityId: data.id,
      metadata: { verificationStatus: data.verificationStatus, prospectStatus: data.prospectStatus, evidenceProvided: Boolean(data.verificationEvidenceUrl) },
    }, sql);
    return { ok: true, prospect: result[0] };
  });

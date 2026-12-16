import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { writeAudit } from "@/lib/bridge/audit";

function iso(value: string | Date | null | undefined) { return value ? new Date(value).toISOString() : ""; }

function requireSuperAdmin(actor: { internalRole: string | null }) {
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
}

export const listAdminBusinessNetwork = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const [prospects, requests, deals, enquiries] = await Promise.all([
      sql<{
        id: string; name: string; official_website: string | null; headquarters_country: string | null;
        buyer_type: string | null; territories: string[]; preferred_languages: string[];
        licensing_models: string[]; public_contact_email: string | null;
        verification_status: string; prospect_status: string; verification_notes: string | null;
        source_name: string; updated_at: string | Date;
      }>`
        select id::text as id, name, official_website, headquarters_country, buyer_type,
          territories, preferred_languages, licensing_models, public_contact_email,
          verification_status, prospect_status, verification_notes, source_name, updated_at
        from bridge_buyer_prospects
        order by updated_at desc, name asc
        limit 500
      `,
      sql<{
        id: string; title_id: string; title_name: string; owner_email: string; owner_name: string;
        target_platform: string; territories: string[]; languages: string[]; exploitation_types: string[];
        status: string; reviewer_note: string | null; owner_notes: string; created_at: string | Date;
      }>`
        select r.id::text as id, r.title_id, t.name as title_name, p.email as owner_email,
          p.display_name as owner_name, r.target_platform, r.territories, r.languages,
          r.exploitation_types, r.status, r.reviewer_note, r.owner_notes, r.created_at
        from bridge_distribution_interest_requests r
        join bridge_titles t on t.id = r.title_id
        join bridge_profiles p on p.user_id = r.owner_user_id
        order by r.created_at desc
        limit 300
      `,
      sql<{
        id: string; title_id: string; title_name: string; buyer_id: string; buyer_email: string;
        status: string; territories: string[]; media_rights: string[]; languages: string[];
        license_fee: string | number; currency: string; created_at: string | Date; updated_at: string | Date;
      }>`
        select d.id::text as id, d.title_id, t.name as title_name, d.buyer_id,
          p.email as buyer_email, d.status, d.territories, d.media_rights, d.languages,
          d.license_fee, d.currency, d.created_at, d.updated_at
        from bridge_deals d
        join bridge_titles t on t.id = d.title_id
        join bridge_profiles p on p.user_id = d.buyer_id
        order by d.updated_at desc nulls last
        limit 300
      `,
      sql<{
        id: string; category: string; enquiry_type: string; contact_name: string; email: string;
        company_name: string; status: string; assigned_to: string | null; created_at: string | Date;
      }>`
        select id, category, enquiry_type, contact_name, email, company_name, status, assigned_to, created_at
        from bridge_business_enquiries
        order by created_at desc
        limit 300
      `,
    ]);
    return {
      prospects: prospects.map((row) => ({ ...row, updated_at: iso(row.updated_at) })),
      requests: requests.map((row) => ({ ...row, created_at: iso(row.created_at) })),
      deals: deals.map((row) => ({
        ...row, license_fee: Number(row.license_fee ?? 0),
        created_at: new Date(row.created_at).toISOString(),
        updated_at: iso(row.updated_at),
      })),
      enquiries: enquiries.map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString() })),
    };
  });

const createProspectInput = z.object({
  name: z.string().trim().min(2).max(180),
  officialWebsite: z.string().url().max(500).optional().or(z.literal("")),
  headquartersCountry: z.string().trim().max(80).optional(),
  buyerType: z.string().trim().max(100).optional(),
  publicContactEmail: z.string().email().max(254).optional().or(z.literal("")),
  territories: z.array(z.string().trim().min(2).max(80)).max(50).default([]),
  preferredLanguages: z.array(z.string().trim().min(2).max(40)).max(30).default([]),
  licensingModels: z.array(z.string().trim().min(2).max(60)).max(20).default([]),
  verificationNotes: z.string().trim().max(2000).optional(),
});

export const createBuyerProspect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createProspectInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string }>`
        insert into bridge_buyer_prospects
          (name, official_website, headquarters_country, buyer_type, public_contact_email,
           territories, preferred_languages, licensing_models, verification_notes,
           verification_status, prospect_status)
        values (
          ${data.name}, nullif(${data.officialWebsite ?? ""}, ""),
          nullif(${data.headquartersCountry ?? ""}, ""), nullif(${data.buyerType ?? ""}, ""),
          nullif(${data.publicContactEmail ?? ""}, ""), ${data.territories},
          ${data.preferredLanguages}, ${data.licensingModels},
          nullif(${data.verificationNotes ?? ""}, ""), 'UNVERIFIED', 'IMPORTED'
        )
        returning id::text as id
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "buyer.prospect_created",
        entityType: "bridge_buyer_prospect", entityId: rows[0].id,
        metadata: { name: data.name, verificationStatus: "UNVERIFIED" },
      }, tx);
      return { id: rows[0].id };
    });
  });

const updateProspectInput = z.object({
  prospectId: z.string().uuid(),
  verificationStatus: z.enum(["UNVERIFIED", "RESEARCHING", "VERIFIED", "REJECTED"]),
  prospectStatus: z.enum(["IMPORTED", "RESEARCHING", "CONTACTED", "APPLIED", "ACTIVE", "INACTIVE", "REJECTED"]),
  verificationNotes: z.string().trim().max(2000).optional(),
});

export const updateBuyerProspect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateProspectInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [existing] = await tx<{ official_website: string | null }>`
        select official_website from bridge_buyer_prospects where id = ${data.prospectId}::uuid for update
      `;
      if (!existing) throw new Error("Buyer prospect not found");
      if (data.verificationStatus === "VERIFIED" && (!existing.official_website || (data.verificationNotes ?? "").trim().length < 12)) {
        throw new Error("Verified status requires an official website and documented verification notes (12+ characters).");
      }
      await tx`
        update bridge_buyer_prospects
        set verification_status = ${data.verificationStatus},
            prospect_status = ${data.prospectStatus},
            verification_notes = coalesce(nullif(${data.verificationNotes ?? ""}, ""), verification_notes),
            source_verified_at = case when ${data.verificationStatus} = 'VERIFIED' then now() else source_verified_at end,
            updated_at = now()
        where id = ${data.prospectId}::uuid
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "buyer.prospect_updated",
        entityType: "bridge_buyer_prospect", entityId: data.prospectId,
        metadata: { verificationStatus: data.verificationStatus, prospectStatus: data.prospectStatus },
      }, tx);
      return { ok: true };
    });
  });

const reviewRequestInput = z.object({
  requestId: z.string().uuid(),
  status: z.enum(["UNDER_REVIEW", "NEEDS_INFORMATION", "DISCUSSION", "DECLINED", "CLOSED"]),
  reviewerNote: z.string().trim().min(8).max(2000),
});

export const reviewDistributionInterestRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewRequestInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`
        update bridge_distribution_interest_requests
        set status = ${data.status}, reviewer_note = ${data.reviewerNote},
            reviewed_by = ${actor.userId}, reviewed_at = now(), updated_at = now()
        where id = ${data.requestId}::uuid
          and status in ('SUBMITTED','UNDER_REVIEW','NEEDS_INFORMATION','DISCUSSION')
        returning id::text as id, status
      `;
      if (!rows[0]) throw new Error("Distribution request not found or already closed");
      await writeAudit({
        actorUserId: actor.userId, action: "distribution_interest.reviewed",
        entityType: "bridge_distribution_interest_request", entityId: rows[0].id,
        metadata: { status: rows[0].status },
      }, tx);
      return { ok: true, status: rows[0].status };
    });
  });

const dealStatusInput = z.object({
  dealId: z.string().uuid(),
  status: z.enum(["IN_REVIEW", "NEGOTIATING", "REJECTED"]),
  note: z.string().trim().min(8).max(2000),
});

export const updateBuyerDealStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dealStatusInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`
        update bridge_deals
        set status = ${data.status}, updated_at = now(),
            deal_terms = coalesce(deal_terms, '{}'::jsonb) || jsonb_build_object('bridge_review_note', ${data.note})
        where id = ${data.dealId}::uuid
          and (
            (${data.status} = 'IN_REVIEW' and status = 'REQUESTED')
            or (${data.status} = 'NEGOTIATING' and status in ('IN_REVIEW','NEGOTIATING'))
            or (${data.status} = 'REJECTED' and status not in ('PAID','LICENSE_ACTIVE','REJECTED'))
          )
        returning id::text as id, status
      `;
      if (!rows[0]) throw new Error("Deal not found or the requested transition is not permitted");
      await writeAudit({
        actorUserId: actor.userId, action: "buyer.deal_status_updated",
        entityType: "bridge_deal", entityId: rows[0].id,
        metadata: { status: rows[0].status },
      }, tx);
      return { ok: true, status: rows[0].status };
    });
  });

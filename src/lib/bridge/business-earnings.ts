import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission, type Actor } from "./rbac";

function requireOwnerAccount(actor: Actor) {
  if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
    throw new Error("Creator or Studio account required");
  }
  if (actor.accountType === "studio" && !actor.organizationId) {
    throw new Error("Active Studio organization required");
  }
}

function ownerSql(actor: Actor) {
  requireOwnerAccount(actor);
  return {
    userId: actor.userId,
    organizationId: actor.accountType === "studio" ? actor.organizationId ?? null : null,
    studio: actor.accountType === "studio",
  };
}

const interestInput = z.object({
  titleId: z.string().min(8).max(160).optional(),
  conceptSubmissionId: z.string().uuid().optional(),
  interestLevel: z.enum(["INTERESTED", "REQUESTED_MATERIALS", "PASSED"]),
  notes: z.string().trim().max(2000).optional(),
  idempotencyKey: z.string().trim().min(12).max(180),
}).refine((value) => Boolean(value.titleId) !== Boolean(value.conceptSubmissionId), {
  message: "Provide exactly one title or concept reference",
});

export const recordBusinessInterest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(interestInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["buyer", "investor"].includes(actor.accountType)) {
      throw new Error("Buyer or Investor account required");
    }
    const sql = await getSql();
    if (data.titleId) {
      const visible = actor.accountType === "buyer"
        ? await sql<{ id: string }>`select id from bridge_titles where id=${data.titleId} and archived_at is null and status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED') limit 1`
        : await sql<{ id: string }>`select t.id from bridge_titles t where t.id=${data.titleId} and t.archived_at is null and (
            exists(select 1 from bridge_title_investors i where i.title_id=t.id and i.investor_user_id=${actor.userId})
            or exists(select 1 from bridge_investor_title_access a where a.title_id=t.id and a.investor_user_id=${actor.userId} and a.revoked_at is null and (a.expires_at is null or a.expires_at>now()))
          ) limit 1`;
      if (!visible[0]) throw new Error("Title not found");
    } else {
      const visible = await sql<{ id: string }>`select c.id from bridge_story_concept_submissions c
        join bridge_titles t on t.id=c.title_id
        where c.id=${data.conceptSubmissionId!}
          and c.curation_status in ('APPROVED')
          and c.introduced_to_buyers_at is not null
          and t.archived_at is null
        limit 1`;
      if (!visible[0]) throw new Error("Concept not found");
    }
    const rows = await sql<{ id: string }>`
      insert into bridge_business_interest_events
        (title_id,concept_submission_id,actor_user_id,actor_account_type,organization_id,interest_level,notes,idempotency_key)
      values (
        ${data.titleId ?? null},${data.conceptSubmissionId ?? null},${actor.userId},${actor.accountType},
        ${actor.organizationId ?? null},${data.interestLevel},${data.notes ?? null},${data.idempotencyKey}
      )
      on conflict (idempotency_key) do update set idempotency_key=excluded.idempotency_key
      returning id
    `;
    return { interestId: rows[0]?.id ?? null };
  });

export const listOwnerBusinessInterests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const owner = ownerSql(actor);
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string | null; concept_submission_id: string | null;
      title_name: string | null; actor_account_type: string; interest_level: string;
      created_at: string | Date; notes: string | null;
    }>`
      select e.id,e.title_id,e.concept_submission_id,t.name as title_name,
        e.actor_account_type,e.interest_level,e.created_at,e.notes
      from bridge_business_interest_events e
      left join bridge_titles t on t.id=coalesce(e.title_id,
        (select c.title_id from bridge_story_concept_submissions c where c.id=e.concept_submission_id))
      where t.owner_user_id=${owner.userId}
        or (${owner.studio} and t.owner_account_type='studio' and t.owner_organization_id=${owner.organizationId})
      order by e.created_at desc limit 250
    `;
    return { interests: rows.map((r) => ({
      id:r.id, titleId:r.title_id, conceptSubmissionId:r.concept_submission_id,
      titleName:r.title_name, interestedAccountType:r.actor_account_type,
      interestLevel:r.interest_level,
      createdAt:r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      notes:r.notes,
    })) };
  });

export const listVerifiedLicensingDeals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const owner = ownerSql(actor);
    const sql = await getSql();
    const rows = await sql<{
      id:string; title_id:string; title_name:string; territories:unknown; languages:unknown;
      window_start:string|Date|null; window_end:string|Date|null; status:string;
      verified_at:string|Date; evidence_document_id:string;
    }>`
      select g.id,g.title_id,t.name as title_name,g.territories,g.languages,
        g.window_start,g.window_end,g.status,v.verified_at,v.evidence_document_id
      from bridge_rights_grants g
      join bridge_titles t on t.id=g.title_id
      join bridge_legal_cases lc on lc.rights_grant_id=g.id and lc.status='APPROVED'
      join bridge_licensing_deal_verifications v on v.rights_grant_id=g.id
      where g.status='VALID' and t.archived_at is null
        and (t.owner_user_id=${owner.userId}
          or (${owner.studio} and t.owner_account_type='studio' and t.owner_organization_id=${owner.organizationId}))
      order by v.verified_at desc limit 200
    `;
    return { deals: rows.map((r) => ({
      id:r.id,titleId:r.title_id,titleName:r.title_name,territories:r.territories,
      languages:r.languages,rightsPeriod:{start:r.window_start,end:r.window_end},
      status:"VERIFIED_SIGNED",verifiedAt:r.verified_at instanceof Date ? r.verified_at.toISOString() : String(r.verified_at),
    })) };
  });

export const getOwnerEarningsSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const owner = ownerSql(actor);
    const sql = await getSql();
    const ledger = await sql<{
      entry_type:string; amount_paise:string|number; currency:string; created_at:string|Date;
    }>`
      select l.entry_type,l.amount_paise,l.currency,l.created_at
      from bridge_financial_ledger l
      join bridge_titles t on t.id=l.title_id
      where (t.owner_user_id=${owner.userId}
        or (${owner.studio} and t.owner_account_type='studio' and t.owner_organization_id=${owner.organizationId}))
      order by l.created_at desc limit 500
    `;
    const settlements = await sql<{
      creator_payable_paise:string|number; investor_payable_paise:string|number;
      bridge_share_paise:string|number; status:string; currency:string;
    }>`
      select s.creator_payable_paise,s.investor_payable_paise,s.bridge_share_paise,s.status,s.currency
      from bridge_title_settlements s join bridge_titles t on t.id=s.title_id
      where (t.owner_user_id=${owner.userId}
        or (${owner.studio} and t.owner_account_type='studio' and t.owner_organization_id=${owner.organizationId}))
      order by s.created_at desc limit 500
    `;
    const totals = settlements.reduce((acc,r) => {
      if (r.status === "ON_HOLD") return acc;
      acc.creatorPayablePaise += Number(r.creator_payable_paise);
      acc.investorPayablePaise += Number(r.investor_payable_paise);
      return acc;
    }, { creatorPayablePaise:0, investorPayablePaise:0 });
    return {
      ledger:ledger.map((r) => ({ entryType:r.entry_type,amountPaise:Number(r.amount_paise),currency:r.currency,
        createdAt:r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at) })),
      payable:{ creatorPayablePaise:totals.creatorPayablePaise, investorPayablePaise:totals.investorPayablePaise,
        currency:"INR", source:"bridge_title_settlements", status:"RECONCILIATION_REQUIRED" },
      note:"Only persisted ledger and settlement rows are returned; no estimated or synthetic revenue is generated.",
    };
  });

export const listOwnerPayoutHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const owner = ownerSql(actor);
    const sql = await getSql();
    const rows = await sql<{
      id:string; amount_paise:string|number; currency:string; status:string; created_at:string|Date;
      provider_payout_reference:string|null; verification_status:string;
    }>`
      select p.id,p.amount_paise,p.currency,p.status,p.created_at,p.provider_payout_reference,b.verification_status
      from bridge_payout_requests p join bridge_payout_beneficiaries b on b.id=p.beneficiary_id
      where (b.beneficiary_type='CREATOR' and b.beneficiary_user_id=${owner.userId})
        or (${owner.studio} and b.beneficiary_type='STUDIO' and b.organization_id=${owner.organizationId})
      order by p.created_at desc limit 100
    `;
    return { payouts:rows.map((r) => ({ id:r.id,amountPaise:Number(r.amount_paise),currency:r.currency,
      status:r.status,beneficiaryStatus:r.verification_status,
      providerReference:r.provider_payout_reference,
      createdAt:r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at) })) };
  });

export const verifyLicensingDealEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ rightsGrantId:z.string().uuid(), evidenceDocumentId:z.string().trim().min(4).max(500), evidenceSha256:z.string().regex(/^[a-fA-F0-9]{64}$/).optional() }))
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor,"title.rights_review");
    if (actor.internalRole !== "super_admin" && actor.internalRole !== "legal_reviewer") {
      throw new Error("Legal reviewer authorization required");
    }
    const sql = await getSql();
    const grant = await sql<{id:string;status:string;legal_status:string}>`
      select g.id,g.status,lc.status as legal_status from bridge_rights_grants g
      join bridge_legal_cases lc on lc.rights_grant_id=g.id
      where g.id=${data.rightsGrantId} order by lc.created_at desc limit 1
    `;
    if (!grant[0] || grant[0].status!=="VALID" || grant[0].legal_status!=="APPROVED") {
      throw new Error("Only a legally approved VALID rights grant can be verified");
    }
    const rows = await sql<{id:string}>`
      insert into bridge_licensing_deal_verifications(rights_grant_id,evidence_document_id,evidence_sha256,verified_by)
      values (${data.rightsGrantId},${data.evidenceDocumentId},${data.evidenceSha256 ?? null},${actor.userId})
      on conflict(rights_grant_id) do nothing returning id
    `;
    return { verified:rows.length===1, verificationId:rows[0]?.id ?? null };
  });

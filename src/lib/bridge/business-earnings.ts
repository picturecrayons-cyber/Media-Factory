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


const beneficiaryInput = z.object({
  provider:z.enum(["RAZORPAY","MANUAL"]),
  providerAccountReference:z.string().trim().min(4).max(240),
});

export const registerPayoutBeneficiary = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(beneficiaryInput)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const owner=ownerSql(actor);
    const sql=await getSql();
    const type=actor.accountType==="studio" ? "STUDIO" : "CREATOR";
    const rows=await sql<{id:string;verification_status:string}>`
      insert into bridge_payout_beneficiaries
        (beneficiary_type,beneficiary_user_id,organization_id,provider,provider_account_reference)
      values (${type},${type==="CREATOR"?owner.userId:null},${type==="STUDIO"?owner.organizationId:null},${data.provider},${data.providerAccountReference})
      on conflict do nothing returning id,verification_status
    `;
    if(rows[0]) return {beneficiaryId:rows[0].id,status:rows[0].verification_status};
    const existing=await sql<{id:string;verification_status:string}>`
      select id,verification_status from bridge_payout_beneficiaries
      where (${type==="CREATOR"} and beneficiary_type='CREATOR' and beneficiary_user_id=${owner.userId})
        or (${type==="STUDIO"} and beneficiary_type='STUDIO' and organization_id=${owner.organizationId})
      limit 1
    `;
    return {beneficiaryId:existing[0]?.id??null,status:existing[0]?.verification_status??"NOT_FOUND"};
  });

export const requestOwnerPayout = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ idempotencyKey:z.string().trim().min(12).max(180) }))
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const owner=ownerSql(actor);
    const sql=await getSql();
    const type=actor.accountType==="studio"?"STUDIO":"CREATOR";
    const beneficiary=await sql<{id:string}>`
      select id from bridge_payout_beneficiaries
      where verification_status='VERIFIED'
        and ((${type==="CREATOR"} and beneficiary_type='CREATOR' and beneficiary_user_id=${owner.userId})
          or (${type==="STUDIO"} and beneficiary_type='STUDIO' and organization_id=${owner.organizationId}))
      limit 1
    `;
    if(!beneficiary[0]) throw new Error("Verified payout beneficiary required");
    const payable=await sql<{amount_paise:string|number;settlement_ids:string[]}>`
      select coalesce(sum(s.creator_payable_paise),0) as amount_paise,
        coalesce(array_agg(s.id::text),array[]::text[]) as settlement_ids
      from bridge_title_settlements s join bridge_titles t on t.id=s.title_id
      where s.status in ('PENDING','PARTIAL','SETTLED')
        and (t.owner_user_id=${owner.userId}
          or (${owner.studio} and t.owner_account_type='studio' and t.owner_organization_id=${owner.organizationId}))
    `;
    const reserved=await sql<{amount_paise:string|number}>`
      select coalesce(sum(p.amount_paise),0) as amount_paise
      from bridge_payout_requests p join bridge_payout_beneficiaries b on b.id=p.beneficiary_id
      where b.id=${beneficiary[0].id} and p.status in ('PENDING_APPROVAL','APPROVED','PAID')
    `;
    const amount=Math.max(0,Number(payable[0]?.amount_paise??0)-Number(reserved[0]?.amount_paise??0));
    if(amount<=0) throw new Error("No reconciled payable balance available");
    const created=await sql.transaction(async tx=>{
      const rows=await tx<{id:string}>`
        insert into bridge_payout_requests(beneficiary_id,amount_paise,idempotency_key,payable_snapshot,requested_by)
        values (${beneficiary[0].id},${amount},${data.idempotencyKey},
          ${JSON.stringify({source:"bridge_title_settlements",settlementIds:payable[0]?.settlement_ids??[],calculatedAt:new Date().toISOString()})}::jsonb,
          ${actor.userId})
        on conflict(idempotency_key) do nothing returning id
      `;
      if(!rows[0]) return null;
      await tx`insert into bridge_payout_events(payout_request_id,event_type,actor_user_id,metadata)
        values (${rows[0].id},'REQUESTED',${actor.userId},'{}'::jsonb)`;
      return rows[0].id;
    });
    return {payoutRequestId:created,amountPaise:created?amount:0,status:created?"PENDING_APPROVAL":"ALREADY_REQUESTED"};
  });

const payoutDecision = z.object({ payoutRequestId:z.string().uuid(), note:z.string().trim().min(3).max(1000).optional() });

export const approveOwnerPayout = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(payoutDecision)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    assertPermission(actor,"finance.record_settlement");
    if(!["finance","admin","super_admin"].includes(actor.internalRole??"")) throw new Error("Finance authorization required");
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const rows=await tx<{id:string;status:string;requested_by:string;verification_status:string}>`
        select p.id,p.status,p.requested_by,b.verification_status
        from bridge_payout_requests p join bridge_payout_beneficiaries b on b.id=p.beneficiary_id
        where p.id=${data.payoutRequestId} for update of p
      `;
      const p=rows[0];
      if(!p || p.status!=="PENDING_APPROVAL" || p.verification_status!=="VERIFIED") throw new Error("Payout is not eligible for approval");
      if(p.requested_by===actor.userId) throw new Error("Requester cannot approve their own payout");
      await tx`update bridge_payout_requests set status='APPROVED',approved_by=${actor.userId},approved_at=now(),updated_at=now() where id=${p.id}`;
      await tx`insert into bridge_payout_events(payout_request_id,event_type,actor_user_id,metadata)
        values (${p.id},'APPROVED',${actor.userId},${JSON.stringify({note:data.note??null})}::jsonb)`;
      return {approved:true,status:"APPROVED"};
    });
  });

export const recordPayoutCompletion = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ payoutRequestId:z.string().uuid(),providerPayoutReference:z.string().trim().min(4).max(240) }))
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    assertPermission(actor,"finance.record_settlement");
    if(!["finance","admin","super_admin"].includes(actor.internalRole??"")) throw new Error("Finance authorization required");
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const rows=await tx<{id:string;status:string}>`
        select id,status from bridge_payout_requests where id=${data.payoutRequestId} for update
      `;
      if(!rows[0] || rows[0].status!=="APPROVED") throw new Error("Only an approved payout can be reconciled as paid");
      await tx`update bridge_payout_requests set status='PAID',provider_payout_reference=${data.providerPayoutReference},paid_at=now(),updated_at=now() where id=${data.payoutRequestId}`;
      await tx`insert into bridge_payout_events(payout_request_id,event_type,actor_user_id,metadata)
        values (${data.payoutRequestId},'PAID',${actor.userId},${JSON.stringify({providerPayoutReference:data.providerPayoutReference})}::jsonb)`;
      return {recorded:true,status:"PAID"};
    });
  });

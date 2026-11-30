import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

/** Claims are assertions only. No canonical title ownership is changed. */
const claimInput = z.object({
  titleId: z.string().min(8).max(128),
  claimedRelationship: z.enum(["RIGHTSHOLDER","AUTHORIZED_REPRESENTATIVE","PRODUCER","SUCCESSOR","OTHER"]),
  claimedRightsScope: z.record(z.string(), z.unknown()).default({}),
});
const reviewInput = z.object({
  claimId: z.string().uuid(),
  decision: z.enum(["UNDER_REVIEW","NEEDS_INFORMATION","REJECTED","APPROVED"]),
  decisionReason: z.string().trim().min(8).max(2000),
  reviewerNotes: z.string().trim().max(4000).optional(),
});

function assertClaimant(actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  if (actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) throw new Error("Verified Creator or Studio account required");
  if (actor.accountType === "studio" && !actor.organizationId) throw new Error("Active Studio organization membership required");
}

export const createIndependentTitleClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(claimInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertClaimant(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [title] = await tx<{ id: string }>`select id from public.bridge_titles where id=${data.titleId} for share`;
      if (!title) throw new Error("Title not found");
      if (actor.accountType === "studio") {
        const [member] = await tx<{ ok: boolean }>`
          select exists(select 1 from public.bridge_organization_memberships
            where user_id=${actor.userId} and organization_id=${actor.organizationId} and status='active') as ok`;
        if (!member?.ok) throw new Error("Active Studio membership required");
      }
      const [active] = await tx<{ id: string }>`
        select id from public.bridge_independent_title_claims
        where title_id=${data.titleId} and claimant_user_id=${actor.userId}
          and status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION') limit 1 for update`;
      if (active) throw new Error("An active claim already exists for this title");
      const id = randomBytes(16).toString("hex");
      const rows = await tx<{ id: string }>`
        insert into public.bridge_independent_title_claims
          (id,title_id,claimant_user_id,claimant_account_type,claimant_organization_id,claimed_relationship,claimed_rights_scope,status)
        values (${id}::uuid,${data.titleId},${actor.userId},${actor.accountType},
          ${actor.accountType === "studio" ? actor.organizationId! : null},
          ${data.claimedRelationship},${JSON.stringify(data.claimedRightsScope)}::jsonb,'PENDING')
        returning id`;
      await tx`insert into public.bridge_independent_title_claim_events
        (claim_id,actor_user_id,event_type,event_metadata)
        values (${rows[0].id},${actor.userId},'CLAIM_SUBMITTED',
          ${JSON.stringify({ claimantAccountType: actor.accountType })}::jsonb)`;
      return { claimId: rows[0].id, status: "PENDING" as const, ownershipTransferred: false };
    });
  });

export const listMyIndependentTitleClaims = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertClaimant(actor);
    const sql = await getSql();
    const rows = await sql<{
      id:string; title_id:string; title_name:string; title_year:number|null; status:string;
      submitted_at:string|Date; updated_at:string|Date; evidence_count:number; verified_evidence_count:number;
    }>`
      select c.id,c.title_id,t.name as title_name,t.year as title_year,c.status,c.submitted_at,c.updated_at,
        count(e.id)::int as evidence_count,
        count(e.id) filter (where e.verification_status='VERIFIED'
          and e.sha256 ~ '^[0-9a-fA-F]{64}$' and e.verified_at is not null
          and e.verified_byte_size=e.expected_byte_size)::int as verified_evidence_count
      from public.bridge_independent_title_claims c
      join public.bridge_titles t on t.id=c.title_id
      left join public.bridge_independent_title_claim_evidence e on e.claim_id=c.id
      where c.claimant_user_id=${actor.userId}
        or (${actor.accountType}='studio' and c.claimant_account_type='studio'
          and c.claimant_organization_id=${actor.organizationId}
          and exists(select 1 from public.bridge_organization_memberships m
            where m.organization_id=c.claimant_organization_id and m.user_id=${actor.userId} and m.status='active'))
      group by c.id,t.name,t.year order by c.updated_at desc limit 100`;
    const claims = rows.map(row => ({
      claimId:row.id,titleId:row.title_id,titleName:row.title_name,year:row.title_year,status:row.status,
      submittedAt:row.submitted_at instanceof Date?row.submitted_at.toISOString():String(row.submitted_at),
      updatedAt:row.updated_at instanceof Date?row.updated_at.toISOString():String(row.updated_at),
      evidenceCount:row.evidence_count,verifiedEvidenceCount:row.verified_evidence_count,
      deliveryVisibility:row.status==="APPROVED",canonicalOwnershipChanged:false,
    }));
    return { claims, counts:{
      total:claims.length,
      pending:claims.filter(c=>["PENDING","UNDER_REVIEW"].includes(c.status)).length,
      needsInformation:claims.filter(c=>c.status==="NEEDS_INFORMATION").length,
      approved:claims.filter(c=>c.status==="APPROVED").length,
      rejected:claims.filter(c=>c.status==="REJECTED").length,
    }};
  });

export const reviewIndependentTitleClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(reviewInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole!=="legal_reviewer") throw new Error("Independent Legal Reviewer role required");
    const sql = await getSql();
    return sql.transaction(async tx => {
      const [claim] = await tx<{id:string;claimant_user_id:string;status:string}>`
        select id,claimant_user_id,status from public.bridge_independent_title_claims
        where id=${data.claimId}::uuid for update`;
      if (!claim) throw new Error("Claim not found");
      if (claim.claimant_user_id===actor.userId) throw new Error("A claimant cannot review their own claim");
      if (["APPROVED","REJECTED"].includes(claim.status)) throw new Error("Final claim decision cannot be overwritten");
      if (data.decision==="APPROVED") {
        const [evidence] = await tx<{ok:boolean}>`
          select exists(select 1 from public.bridge_independent_title_claim_evidence
            where claim_id=${claim.id}::uuid and verification_status='VERIFIED'
              and sha256 ~ '^[0-9a-fA-F]{64}$' and verified_at is not null
              and verified_byte_size=expected_byte_size) as ok`;
        if (!evidence?.ok) throw new Error("Approval requires verified, checksum-bound claim evidence");
      }
      await tx`insert into public.bridge_independent_title_claim_reviews
        (claim_id,reviewer_user_id,decision,reviewer_notes,decision_reason)
        values (${claim.id}::uuid,${actor.userId},${data.decision},${data.reviewerNotes??null},${data.decisionReason})`;
      await tx`update public.bridge_independent_title_claims
        set status=${data.decision},reviewer_user_id=${actor.userId},
          reviewer_notes=${data.reviewerNotes??null},decision_reason=${data.decisionReason},
          reviewed_at=now(),updated_at=now() where id=${claim.id}::uuid`;
      await tx`insert into public.bridge_independent_title_claim_events
        (claim_id,actor_user_id,event_type,event_metadata)
        values (${claim.id}::uuid,${actor.userId},'LEGAL_DECISION',
          ${JSON.stringify({decision:data.decision})}::jsonb)`;
      return {claimId:claim.id,status:data.decision,ownershipTransferred:false,titleOwnerChanged:false};
    });
  });

export const listCreatorOwnershipClaims = listMyIndependentTitleClaims;

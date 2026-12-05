import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { assertBuyerPublishable } from "./buyer-visibility";

const id = z.string().uuid();
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type OpportunityListRow = { id:string; opportunity_kind:string; title_name:string; language:string|null; year:number|null; publication_state:string; participant_grant_id:string; expires_at:string|null };
type OfferListRow = { id:string; version:number; offer_status:string; terms_json:string; proposer_user_id:string; proposer_role:string; created_at:string; responded_at:string|null; response_note:string|null };
type EventListRow = { id:string; event_type:string; event_payload_json:string; actor_user_id:string; created_at:string };
type AgreementListRow = { id:string; version:number; agreement_status:string; terms_json:string; document_reference:string|null; created_at:string; signatures_json:string };

const termsSchema = z.record(z.string(), z.unknown());

function requireSuperAdmin(actor: { internalRole: string | null; emailVerified: boolean }) {
  if (!actor.emailVerified || actor.internalRole !== "super_admin") throw new Error("Super Admin permission required");
}

function requireLegalReviewer(actor: { internalRole: string | null; emailVerified: boolean; userId: string }) {
  if (!actor.emailVerified || actor.internalRole !== "legal_reviewer") {
    throw new Error("Legal Reviewer permission required");
  }
  assertPermission(actor as Parameters<typeof assertPermission>[0], "title.rights_review");
}

function privateObjectKey(value: string) {
  return value.length <= 500 && !/^https?:\/\//i.test(value) && !value.includes("..") && !value.startsWith("/");
}

async function hasOpportunityOwnerScope(
  tx: Awaited<ReturnType<typeof getSql>>,
  opportunityId: string,
  actor: { userId: string; accountType: string; internalRole: string | null; organizationId?: string | null },
): Promise<boolean> {
  if (actor.internalRole) return false;
  const [scope] = await tx<{ owner_user_id:string; owner_organization_id:string|null; owner_account_type:string }>`
    select o.owner_user_id,t.owner_organization_id,t.owner_account_type
    from bridge_commercial_opportunities o
    join bridge_titles t on t.id=o.source_title_id
    where o.id=${opportunityId}`;
  if (!scope) return false;
  if (scope.owner_user_id===actor.userId) return true;
  if (actor.accountType!=="studio" || !actor.organizationId ||
      scope.owner_account_type!=="studio" || scope.owner_organization_id!==actor.organizationId) return false;
  const [membership] = await tx<{ authorized:boolean }>`
    select exists(select 1 from bridge_organization_memberships
      where organization_id=${actor.organizationId}::uuid
        and user_id=${actor.userId} and status='active'
        and membership_role in ('owner','admin')) as authorized`;
  return Boolean(membership?.authorized);
}

export const publishCommercialOpportunity = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ opportunityId: id, buyerVisible: z.boolean(), investorVisible: z.boolean() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [op] = await tx<{ id: string; opportunity_kind: string; source_title_id: string; status: string; owner_user_id: string; title_owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; publication_state: string }>`
        select o.id,o.opportunity_kind,o.source_title_id,t.status,o.owner_user_id,
          t.owner_user_id as title_owner_user_id,t.owner_account_type,t.owner_organization_id,o.publication_state
        from bridge_commercial_opportunities o join bridge_titles t on t.id=o.source_title_id
        where o.id=${data.opportunityId} for update`;
      if (!op) throw new Error("Opportunity not found");
      const [ownership] = await tx<{ authorized: boolean }>`
        select (
          ${op.owner_user_id}=${op.title_owner_user_id}
          or (
            ${op.owner_account_type}='studio'
            and ${op.owner_organization_id}::uuid is not null
            and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id=${op.owner_organization_id}::uuid
                and m.user_id=${op.owner_user_id}
                and m.status='active'
                and m.membership_role in ('owner','admin')
            )
          )
        ) as authorized`;
      if (!ownership?.authorized) throw new Error("Opportunity creator is not an authorized owner/admin of the canonical title organization");
      if (["CLOSED","WITHDRAWN"].includes(op.publication_state)) throw new Error("Closed or withdrawn opportunities cannot be republished");
      if (op.opportunity_kind === "FINISHED_FILM" && data.buyerVisible) {
        await assertBuyerPublishable(op.source_title_id);
      }
      if (op.opportunity_kind === "STORY_CONCEPT") {
        const [concept] = await tx<{ curation_status: string; introduced_to_buyers_at: Date | null }>`
          select curation_status,introduced_to_buyers_at
          from bridge_story_concept_submissions where title_id=${op.source_title_id} for update`;
        if (!concept || concept.curation_status !== "INTRODUCED_TO_BUYERS" || !concept.introduced_to_buyers_at) {
          throw new Error("Story / Concept must complete the existing curation and buyer-introduction workflow");
        }
        if (data.buyerVisible) {
          const [clearance] = await tx<{ rights_status: string; legal_status: string; evidence_reference: string; reviewer_user_id: string }>`
            select rights_status,legal_status,evidence_reference,reviewer_user_id
            from bridge_opportunity_source_clearance_reviews where opportunity_id=${op.id}
            order by reviewed_at desc, id desc limit 1`;
          if (!clearance || clearance.rights_status !== "APPROVED" || clearance.legal_status !== "APPROVED" ||
            !clearance.evidence_reference || clearance.reviewer_user_id === op.owner_user_id) {
            throw new Error("Independent Legal rights-clearance evidence is required before Story / Concept buyer publication");
          }
        }
      }
      if (data.investorVisible) {
        const [investorGate] = await tx<{ eligible: boolean }>`
          select public.bridge_commercial_opportunity_is_eligible(${op.id}::uuid,'INVESTOR') as eligible`;
        if (!investorGate?.eligible) throw new Error("Independent Legal investor-eligibility approval is required before Investor publication");
      }
      const state = data.buyerVisible ? "BUYER_DISCOVERABLE" : data.investorVisible ? "INVESTOR_DISCOVERABLE" : "DRAFT";
      await tx`update bridge_commercial_opportunities set publication_state=${state},
        buyer_visibility=${data.buyerVisible},investor_visibility=${data.investorVisible},
        published_by=${actor.userId},published_at=${data.buyerVisible || data.investorVisible ? new Date().toISOString() : null},updated_by=${actor.userId},updated_at=now()
        where id=${data.opportunityId}`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${data.opportunityId},${actor.userId},'opportunity.published','bridge_commercial_opportunity',
          ${data.opportunityId},${JSON.stringify({buyerVisible:data.buyerVisible,investorVisible:data.investorVisible})}::jsonb)`;
      return { publicationState: state };
    });
  });

export const revokeOpportunityParticipant = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ participantGrantId: id, reason: z.string().trim().min(8).max(1000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [grant] = await tx<{ id: string; opportunity_id: string; grant_status: string }>`
        select id,opportunity_id,grant_status from bridge_opportunity_participants where id=${data.participantGrantId} for update`;
      if (!grant || grant.grant_status !== "ACTIVE") throw new Error("Active participant grant not found");
      await tx`update bridge_opportunity_participants set grant_status='REVOKED',revoked_at=now() where id=${grant.id}`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${grant.opportunity_id},${actor.userId},'participant.revoked','bridge_opportunity_participant',
          ${grant.id},${JSON.stringify({reason:data.reason})}::jsonb)`;
      return { revoked: true };
    });
  });

export const listAuthorizedCommercialOpportunities = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["buyer","investor"].includes(actor.accountType)) throw new Error("Buyer or Investor account required");
    const participantClass = actor.accountType === "buyer" ? "BUYER" : "INVESTOR";
    const sql = await getSql();
    const rows = await sql<OpportunityListRow>`
      select o.id,o.opportunity_kind,t.name as title_name,t.language,t.year,
        o.publication_state,p.id as participant_grant_id,p.expires_at::text as expires_at
      from bridge_opportunity_participants p
      join bridge_commercial_opportunities o on o.id=p.opportunity_id
      join bridge_titles t on t.id=o.source_title_id
      where p.participant_user_id=${actor.userId}
        and p.participant_class=${participantClass}
        and p.grant_status='ACTIVE'
        and (p.expires_at is null or p.expires_at>now())
        and ((${participantClass}='BUYER' and o.buyer_visibility)
          or (${participantClass}='INVESTOR' and o.investor_visibility))
        and o.publication_state not in ('CLOSED','WITHDRAWN')
        and public.bridge_commercial_opportunity_is_eligible(o.id, ${participantClass})
      order by o.updated_at desc limit 100`;
    return { opportunities: rows };
  });

const counterofferInput = z.object({ enquiryId: id, parentOfferId: id, terms: termsSchema, expiresAt: z.string().datetime().optional() });
export const submitOpportunityCounteroffer = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(counterofferInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [thread] = await tx<{ id: string; opportunity_id: string; participant_id: string; participant_user_id: string; participant_class: string; owner_user_id: string; grant_status: string; expires_at: Date | null }>`
        select e.id,e.opportunity_id,e.participant_id,e.participant_user_id,e.participant_class,o.owner_user_id,p.grant_status,p.expires_at
        from bridge_opportunity_enquiries e
        join bridge_commercial_opportunities o on o.id=e.opportunity_id
        join bridge_opportunity_participants p on p.id=e.participant_id
        where e.id=${data.enquiryId} and p.grant_status='ACTIVE'
          and (p.expires_at is null or p.expires_at>now())
          and public.bridge_commercial_opportunity_is_eligible(o.id,e.participant_class) for update`;
      if (!thread) throw new Error("Not found");
      const isOwner = await hasOpportunityOwnerScope(tx,thread.opportunity_id,actor);
      const isParticipant = actor.userId === thread.participant_user_id &&
        actor.accountType === thread.participant_class.toLowerCase() && ["buyer","investor"].includes(actor.accountType) && thread.grant_status === "ACTIVE" &&
        (!thread.expires_at || new Date(thread.expires_at) > new Date());
      if (!isOwner && !isParticipant) throw new Error("Forbidden");
      const [parent] = await tx<{ id: string; proposer_user_id: string; proposer_role: string; offer_status: string }>`
        select id,proposer_user_id,proposer_role,offer_status from bridge_opportunity_offers
        where id=${data.parentOfferId} and enquiry_id=${data.enquiryId} for update`;
      if (!parent || parent.offer_status !== "SUBMITTED" || parent.proposer_user_id === actor.userId ||
        (parent.proposer_role === "OWNER" && (isOwner || !isParticipant)) ||
        (parent.proposer_role === "PARTICIPANT" && !isOwner)) {
        throw new Error("Counteroffer must come from the other authorized party");
      }
      if (data.expiresAt && new Date(data.expiresAt) <= new Date()) throw new Error("Offer expiry must be in the future");
      const [version] = await tx<{ next_version: number }>`
        select coalesce(max(version),0)+1 as next_version from bridge_opportunity_offers where enquiry_id=${data.enquiryId}`;
      const [offer] = await tx<{ id: string }>`
        insert into bridge_opportunity_offers
          (opportunity_id,enquiry_id,participant_id,proposer_user_id,proposer_role,version,terms,expires_at,parent_offer_id)
        values (${thread.opportunity_id},${thread.id},${thread.participant_id},${actor.userId},
          ${isOwner ? "OWNER" : "PARTICIPANT"},${version.next_version},${JSON.stringify(data.terms)}::jsonb,
          ${data.expiresAt ?? null},${parent.id}) returning id`;
      await tx`update bridge_opportunity_offers set offer_status='COUNTERED' where id=${parent.id}`;
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,offer_id,actor_user_id,event_type,event_payload)
        values(${thread.opportunity_id},${thread.id},${offer.id},${actor.userId},
          'COUNTEROFFER_SUBMITTED',${JSON.stringify({version:version.next_version})}::jsonb)`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${thread.opportunity_id},${actor.userId},'offer.countered','bridge_opportunity_offer',
          ${offer.id},${JSON.stringify({version:version.next_version,parentOfferId:parent.id})}::jsonb)`;
      return { offerId: offer.id, version: version.next_version };
    });
  });

const respondOfferInput = z.object({ offerId: id, decision: z.enum(["ACCEPT_IN_PRINCIPLE","REJECT"]), note: z.string().trim().min(8).max(2000) });
export const respondToOpportunityOffer = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(respondOfferInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; enquiry_id: string; opportunity_id: string; participant_user_id: string; participant_class: string; owner_user_id: string; proposer_user_id: string; proposer_role: string; offer_status: string; participant_id: string; grant_status: string; expires_at: Date | null }>`
        select f.id,f.enquiry_id,f.opportunity_id,e.participant_user_id,o.owner_user_id,
          f.proposer_user_id,f.proposer_role,f.offer_status,e.participant_id,e.participant_class,p.grant_status,p.expires_at
        from bridge_opportunity_offers f
        join bridge_opportunity_enquiries e on e.id=f.enquiry_id
        join bridge_commercial_opportunities o on o.id=f.opportunity_id
        join bridge_opportunity_participants p on p.id=e.participant_id
        where f.id=${data.offerId} and p.grant_status='ACTIVE'
          and (p.expires_at is null or p.expires_at>now())
          and public.bridge_commercial_opportunity_is_eligible(o.id,e.participant_class) for update`;
      if (!row || row.offer_status !== "SUBMITTED" || row.proposer_user_id === actor.userId) throw new Error("Offer is not available for response");
      const isOwner = await hasOpportunityOwnerScope(tx,row.opportunity_id,actor);
      const isParticipant = actor.userId === row.participant_user_id &&
        actor.accountType === row.participant_class.toLowerCase() && ["buyer","investor"].includes(actor.accountType) && row.grant_status === "ACTIVE" &&
        (!row.expires_at || new Date(row.expires_at) > new Date());
      if (!isOwner && !isParticipant) throw new Error("Forbidden");
      if ((row.proposer_role === "PARTICIPANT" && !isOwner) || (row.proposer_role === "OWNER" && !isParticipant)) {
        throw new Error("Only the counterparty may respond to this offer");
      }
      const status = data.decision === "ACCEPT_IN_PRINCIPLE" ? "ACCEPTED_IN_PRINCIPLE" : "REJECTED";
      await tx`update bridge_opportunity_offers set offer_status=${status},responded_by=${actor.userId},
        responded_at=now(),response_note=${data.note} where id=${row.id}`;
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,offer_id,actor_user_id,event_type,event_payload)
        values(${row.opportunity_id},${row.enquiry_id},${row.id},${actor.userId},
          ${data.decision === "ACCEPT_IN_PRINCIPLE" ? "OFFER_ACCEPTED_IN_PRINCIPLE" : "OFFER_REJECTED"},
          ${JSON.stringify({note:data.note})}::jsonb)`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${row.opportunity_id},${actor.userId},'offer.responded','bridge_opportunity_offer',
          ${row.id},${JSON.stringify({decision:data.decision})}::jsonb)`;
      return { status };
    });
  });

const agreementInput = z.object({ enquiryId: id, offerId: id, terms: termsSchema, documentReference: z.string().max(500).optional().refine((value)=>!value||privateObjectKey(value),"Use a private OCI object key") });
export const createOpportunityAgreementDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(agreementInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [thread] = await tx<{ id: string; opportunity_id: string; participant_id: string; owner_user_id: string; participant_user_id: string }>`
        select e.id,e.opportunity_id,e.participant_id,o.owner_user_id,e.participant_user_id
        from bridge_opportunity_enquiries e join bridge_commercial_opportunities o on o.id=e.opportunity_id
        join bridge_opportunity_participants p on p.id=e.participant_id
        where e.id=${data.enquiryId} and p.grant_status='ACTIVE'
          and (p.expires_at is null or p.expires_at>now())
          and public.bridge_commercial_opportunity_is_eligible(o.id,e.participant_class) for update`;
      const ownerScope = thread ? await hasOpportunityOwnerScope(tx,thread.opportunity_id,actor) : false;
      if (!thread || (!ownerScope && actor.internalRole !== "super_admin")) throw new Error("Owner, Studio owner/admin or Super Admin permission required");
      const [latestAgreement] = await tx<{ agreement_status: string }>`
        select agreement_status from bridge_opportunity_agreements
        where enquiry_id=${data.enquiryId} order by version desc limit 1 for update`;
      if (latestAgreement && latestAgreement.agreement_status !== "REJECTED") {
        throw new Error("A new agreement version can only be drafted after Legal rejection");
      }
      const [offer] = await tx<{ id: string; offer_status: string; opportunity_id: string; enquiry_id: string }>`
        select id,offer_status,opportunity_id,enquiry_id from bridge_opportunity_offers
        where id=${data.offerId} and enquiry_id=${data.enquiryId} for update`;
      if (!offer || offer.offer_status !== "ACCEPTED_IN_PRINCIPLE" || offer.opportunity_id !== thread.opportunity_id) {
        throw new Error("Agreement requires an accepted-in-principle offer");
      }
      const [version] = await tx<{ next_version: number }>`
        select coalesce(max(version),0)+1 as next_version from bridge_opportunity_agreements where enquiry_id=${data.enquiryId}`;
      const [agreement] = await tx<{ id: string }>`
        insert into bridge_opportunity_agreements
          (opportunity_id,enquiry_id,participant_id,offer_id,version,terms,document_reference,created_by)
        values(${thread.opportunity_id},${thread.id},${thread.participant_id},${offer.id},${version.next_version},
          ${JSON.stringify(data.terms)}::jsonb,${data.documentReference ?? null},${actor.userId}) returning id`;
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,actor_user_id,event_type,event_payload)
        values(${thread.opportunity_id},${thread.id},${actor.userId},'AGREEMENT_CREATED',
          ${JSON.stringify({agreementId:agreement.id,version:version.next_version})}::jsonb)`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${thread.opportunity_id},${actor.userId},'agreement.drafted','bridge_opportunity_agreement',
          ${agreement.id},${JSON.stringify({version:version.next_version})}::jsonb)`;
      return { agreementId: agreement.id, version: version.next_version, status: "DRAFT" as const };
    });
  });

const legalSubmitInput = z.object({ agreementId: id });
export const submitOpportunityAgreementForLegal = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(legalSubmitInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole || !["admin","super_admin"].includes(actor.internalRole)) throw new Error("Admin permission required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; agreement_status: string }>`
        select id,opportunity_id,agreement_status from bridge_opportunity_agreements where id=${data.agreementId} for update`;
      if (!row || row.agreement_status !== "DRAFT") throw new Error("Only draft agreements can be submitted for Legal review");
      await tx`update bridge_opportunity_agreements set agreement_status='LEGAL_REVIEW' where id=${row.id}`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id)
        values(${row.opportunity_id},${actor.userId},'agreement.submitted_for_legal','bridge_opportunity_agreement',${row.id})`;
      return { submitted: true };
    });
  });

const legalDecisionInput = z.object({ agreementId: id, decision: z.enum(["APPROVED","REJECTED"]), note: z.string().trim().min(8).max(4000), documentSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(), documentByteSize: z.number().int().positive().optional() });
export const reviewOpportunityAgreementLegal = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(legalDecisionInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireLegalReviewer(actor);
    const sql = await getSql();
    const [document] = await sql<{ document_reference: string | null }>`
      select document_reference from bridge_opportunity_agreements where id=${data.agreementId}`;
    let verifiedDocument: { byteSize: number; etag: string | null; sha256: string; verified: true } | null = null;
    if (data.decision === "APPROVED") {
      if (!document?.document_reference || !privateObjectKey(document.document_reference) ||
        !data.documentSha256 || !data.documentByteSize) {
        throw new Error("A private agreement document with SHA-256 evidence is required for Legal approval");
      }
      const { verifyObjectSha256 } = await import("./oci-object-storage.server");
      verifiedDocument = await verifyObjectSha256(document.document_reference,data.documentSha256,data.documentByteSize);
      if (!verifiedDocument.verified || !verifiedDocument.byteSize || !verifiedDocument.etag) {
        throw new Error("Agreement document evidence could not be verified in OCI");
      }
    }
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; agreement_status: string; created_by: string; owner_user_id: string; participant_user_id: string; owner_organization_id: string | null; document_reference: string | null }>`
        select a.id,a.opportunity_id,a.agreement_status,a.created_by,o.owner_user_id,e.participant_user_id,t.owner_organization_id,a.document_reference
        from bridge_opportunity_agreements a join bridge_commercial_opportunities o on o.id=a.opportunity_id
        join bridge_opportunity_enquiries e on e.id=a.enquiry_id join bridge_titles t on t.id=o.source_title_id
        where a.id=${data.agreementId} for update`;
      if (!row || row.document_reference !== document?.document_reference || row.agreement_status !== "LEGAL_REVIEW" || row.created_by === actor.userId || row.owner_user_id === actor.userId || row.participant_user_id === actor.userId ||
        (actor.organizationId && row.owner_organization_id === actor.organizationId)) {
        throw new Error("Independent Legal review is required");
      }
      const status = data.decision === "APPROVED" ? "LEGAL_APPROVED" : "REJECTED";
      await tx`update bridge_opportunity_agreements set agreement_status=${status},
        legal_reviewed_by=${data.decision === "APPROVED" ? actor.userId : null},legal_reviewed_at=${data.decision === "APPROVED" ? new Date().toISOString() : null},document_byte_size=${verifiedDocument?.byteSize ?? null},document_etag=${verifiedDocument?.etag ?? null},document_sha256=${verifiedDocument?.sha256 ?? null} where id=${row.id}`;
      await tx`insert into bridge_opportunity_agreement_legal_reviews(agreement_id,decision,reviewer_user_id,reviewer_note)
        values(${row.id},${data.decision},${actor.userId},${data.note})`;
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,actor_user_id,event_type,event_payload)
        select ${row.opportunity_id},a.enquiry_id,${actor.userId},
          ${data.decision === "APPROVED" ? "AGREEMENT_LEGAL_APPROVED" : "AGREEMENT_LEGAL_REJECTED"},
          ${JSON.stringify({agreementId:row.id})}::jsonb
        from bridge_opportunity_agreements a where a.id=${row.id}`;
      await tx`insert into bridge_commercial_network_audit(opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${row.opportunity_id},${actor.userId},'agreement.legal_review','bridge_opportunity_agreement',
          ${row.id},${JSON.stringify({decision:data.decision})}::jsonb)`;
      return { status };
    });
  });

const signatoryInput = z.object({ agreementId: id, ownerSignatoryUserId: z.string().min(1).max(160) });
export const assignOpportunitySignatories = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(signatoryInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; owner_user_id: string; enquiry_id: string; participant_id: string; participant_user_id: string; agreement_status: string }>`
        select a.id,a.opportunity_id,o.owner_user_id,a.enquiry_id,e.participant_id,e.participant_user_id,a.agreement_status
        from bridge_opportunity_agreements a
        join bridge_commercial_opportunities o on o.id=a.opportunity_id
        join bridge_opportunity_enquiries e on e.id=a.enquiry_id
        join bridge_opportunity_participants p on p.id=e.participant_id
        where a.id=${data.agreementId} and p.grant_status='ACTIVE'
          and (p.expires_at is null or p.expires_at>now()) for update`;
      if (!row || row.agreement_status !== "LEGAL_APPROVED" || row.owner_user_id !== data.ownerSignatoryUserId) {
        throw new Error("Legal-approved agreement and owner signatory are required");
      }
      const [owner] = await tx<{ user_id: string; display_name: string; email_verified: boolean }>`
        select user_id,display_name,email_verified from bridge_profiles where user_id=${row.owner_user_id}`;
      const [participant] = await tx<{ user_id: string; display_name: string; email_verified: boolean }>`
        select user_id,display_name,email_verified from bridge_profiles where user_id=${row.participant_user_id}`;
      if (!owner?.email_verified || !participant?.email_verified) throw new Error("Both signatories require verified Bridge accounts");
      await tx`insert into bridge_opportunity_agreement_signatories
        (agreement_id,participant_id,signatory_party,signatory_user_id,signatory_name)
        values(${row.id},null,'OWNER',${owner.user_id},${owner.display_name})
        on conflict(agreement_id,signatory_user_id) do nothing`;
      await tx`insert into bridge_opportunity_agreement_signatories
        (agreement_id,participant_id,signatory_party,signatory_user_id,signatory_name)
        values(${row.id},${row.participant_id},'PARTICIPANT',${participant.user_id},${participant.display_name})
        on conflict(agreement_id,signatory_user_id) do nothing`;
      await writeAudit({actorUserId:actor.userId,action:"opportunity.agreement.signatories_assigned",
        entityType:"bridge_opportunity_agreement",entityId:row.id},tx);
      return { assigned: true };
    });
  });

const signatureInput = z.object({
  signatoryId: id,
  evidenceObjectKey: z.string().min(8).max(500).refine(privateObjectKey,"A private storage object key is required"),
  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  evidenceByteSize: z.number().int().positive(),
});
export const recordOpportunitySignature = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(signatureInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const { verifyObjectSha256 } = await import("./oci-object-storage.server");
    const verifiedSignature = await verifyObjectSha256(data.evidenceObjectKey,data.evidenceSha256,data.evidenceByteSize);
    if (!verifiedSignature.verified || !verifiedSignature.byteSize || !verifiedSignature.etag) {
      throw new Error("Signature evidence could not be verified in OCI");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; agreement_id: string; opportunity_id: string; enquiry_id: string; signatory_user_id: string; signature_status: string; agreement_status: string; signatory_party: string; participant_grant_status: string | null; participant_expires_at: Date | null }>`
        select s.id,s.agreement_id,a.opportunity_id,a.enquiry_id,s.signatory_user_id,s.signature_status,
          a.agreement_status,s.signatory_party,p.grant_status as participant_grant_status,p.expires_at as participant_expires_at
        from bridge_opportunity_agreement_signatories s
        join bridge_opportunity_agreements a on a.id=s.agreement_id
        left join bridge_opportunity_participants p on p.id=s.participant_id
        where s.id=${data.signatoryId} for update`;
      if (!row || row.signatory_user_id !== actor.userId || row.signature_status !== "PENDING" ||
        row.agreement_status !== "LEGAL_APPROVED" ||
        (row.signatory_party === "PARTICIPANT" && (row.participant_grant_status !== "ACTIVE" || (row.participant_expires_at && new Date(row.participant_expires_at) <= new Date())))) {
        throw new Error("Assigned signatory and Legal-approved agreement are required");
      }
      await tx`update bridge_opportunity_agreement_signatories set signature_status='SIGNED',
        signed_at=now(),signature_object_key=${data.evidenceObjectKey},signature_sha256=${data.evidenceSha256},signature_byte_size=${verifiedSignature.byteSize},signature_etag=${verifiedSignature.etag}
        where id=${row.id}`;
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,actor_user_id,event_type,event_payload)
        values(${row.opportunity_id},${row.enquiry_id},${actor.userId},'AGREEMENT_SIGNATURE_RECORDED',
          ${JSON.stringify({agreementId:row.agreement_id})}::jsonb)`;
      await writeAudit({actorUserId:actor.userId,action:"opportunity.agreement.signature_recorded",
        entityType:"bridge_opportunity_agreement",entityId:row.agreement_id,
        metadata:{evidenceSha256:data.evidenceSha256}},tx);
      // Signature evidence is not independently verified here. Do not set EXECUTED.
      return { recorded: true, agreementExecuted: false };
    });
  });

export const listOpportunityNegotiationThread = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ enquiryId: id }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const [thread] = await sql<{
      id:string; opportunity_id:string; participant_user_id:string; participant_class:string;
      owner_user_id:string; owner_organization_id:string|null; grant_status:string; expires_at:string|null;
    }>`
      select e.id,e.opportunity_id,e.participant_user_id,e.participant_class,o.owner_user_id,
        t.owner_organization_id,p.grant_status,p.expires_at::text as expires_at
      from bridge_opportunity_enquiries e
      join bridge_commercial_opportunities o on o.id=e.opportunity_id
      join bridge_titles t on t.id=o.source_title_id
      join bridge_opportunity_participants p on p.id=e.participant_id
      where e.id=${data.enquiryId}`;
    const isOwner = Boolean(thread && actor.userId === thread.owner_user_id);
    let studioManager = false;
    if (thread?.owner_organization_id && actor.accountType === "studio" && actor.organizationId === thread.owner_organization_id) {
      const memberships = await sql<{ membership_role:string }>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' limit 1`;
      studioManager = ["owner","admin"].includes(memberships[0]?.membership_role ?? "");
    }
    const isActiveParticipant = Boolean(thread && actor.userId === thread.participant_user_id &&
      thread.grant_status === "ACTIVE" && (!thread.expires_at || new Date(thread.expires_at) > new Date()) &&
      !actor.internalRole && actor.accountType === thread.participant_class.toLowerCase());
    if (!thread || (!isOwner && !isActiveParticipant && !studioManager)) throw new Error("Not found");
    const offerRows = await sql<OfferListRow>`
      select id,version,offer_status,terms::text as terms_json,proposer_user_id,proposer_role,
        created_at::text as created_at,responded_at::text as responded_at,response_note
      from bridge_opportunity_offers where enquiry_id=${data.enquiryId} order by version asc`;
    const eventRows = await sql<EventListRow>`
      select id,event_type,event_payload::text as event_payload_json,actor_user_id,created_at::text as created_at
      from bridge_opportunity_negotiation_events where enquiry_id=${data.enquiryId}
      order by created_at asc,id asc`;
    const offers = offerRows.map(row => ({
      id:row.id,version:row.version,offer_status:row.offer_status,terms:JSON.parse(row.terms_json) as JsonValue,
      proposer_user_id:row.proposer_user_id,proposer_role:row.proposer_role,created_at:row.created_at,
      responded_at:row.responded_at,response_note:row.response_note
    }));
    const events = eventRows.map(row => ({
      id:row.id,event_type:row.event_type,event_payload:JSON.parse(row.event_payload_json) as JsonValue,
      actor_user_id:row.actor_user_id,created_at:row.created_at
    }));
    return { offers, events };
  });


const enquiryResponseInput = z.object({
  enquiryId: id,
  status: z.enum(["UNDER_REVIEW","RESPONDED","CLOSED"]),
  response: z.string().trim().max(8000).optional(),
});
export const respondToOpportunityEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(enquiryResponseInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole && actor.internalRole !== "super_admin") throw new Error("Forbidden");
    if (data.status === "RESPONDED" && !data.response?.trim()) throw new Error("A written response is required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; owner_user_id: string; owner_organization_id: string | null; status: string }>`
        select e.id,e.opportunity_id,o.owner_user_id,t.owner_organization_id,e.status
        from bridge_opportunity_enquiries e
        join bridge_commercial_opportunities o on o.id=e.opportunity_id
        join bridge_titles t on t.id=o.source_title_id
        join bridge_opportunity_participants p on p.id=e.participant_id
        where e.id=${data.enquiryId} and p.grant_status='ACTIVE'
          and (p.expires_at is null or p.expires_at>now())
          and public.bridge_commercial_opportunity_is_eligible(o.id,e.participant_class) for update`;
      if (!row) throw new Error("Not found");
      let studioManager = false;
      if (actor.accountType === "studio" && actor.organizationId && actor.organizationId === row.owner_organization_id) {
        const memberships = await tx<{ membership_role: string }>`
          select membership_role from bridge_organization_memberships
          where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' for update`;
        studioManager = ["owner","admin"].includes(memberships[0]?.membership_role ?? "");
      }
      const isOwner = actor.userId === row.owner_user_id || studioManager;
      if (!isOwner && actor.internalRole !== "super_admin") throw new Error("Forbidden");
      if (["WITHDRAWN","CLOSED"].includes(row.status)) throw new Error("Enquiry is closed");
      await tx`update bridge_opportunity_enquiries set status=${data.status},
        owner_response=${data.response?.trim() ?? null},updated_at=now() where id=${row.id}`;
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,actor_user_id,event_type,event_payload)
        values(${row.opportunity_id},${row.id},${actor.userId},'ENQUIRY_STATUS_CHANGED',
          ${JSON.stringify({status:data.status,response:data.response?.trim() ?? null})}::jsonb)`;
      await writeAudit({actorUserId:actor.userId,action:"opportunity.enquiry.respond",
        entityType:"bridge_opportunity_enquiry",entityId:row.id,metadata:{status:data.status}},tx);
      return { status: data.status };
    });
  });


export const listCommercialOpportunityQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const opportunities = await sql<{
      id:string; opportunity_kind:string; source_title_id:string; title_name:string; owner_user_id:string;
      publication_state:string; buyer_visibility:boolean; investor_visibility:boolean; created_at:string; active_participants:number;
    }>`
      select o.id,o.opportunity_kind,o.source_title_id,t.name as title_name,o.owner_user_id,
        o.publication_state,o.buyer_visibility,o.investor_visibility,o.created_at::text as created_at,
        (select count(*)::int from bridge_opportunity_participants p where p.opportunity_id=o.id and p.grant_status='ACTIVE' and (p.expires_at is null or p.expires_at>now())) as active_participants
      from bridge_commercial_opportunities o
      join bridge_titles t on t.id=o.source_title_id
      order by o.created_at desc limit 200`;
    const participants = await sql<{
      id:string; opportunity_id:string; participant_user_id:string; participant_class:string;
      grant_status:string; expires_at:string|null; email:string; display_name:string|null;
    }>`
      select p.id,p.opportunity_id,p.participant_user_id,p.participant_class,
        case when p.grant_status='ACTIVE' and p.expires_at is not null and p.expires_at<=now() then 'EXPIRED' else p.grant_status end as grant_status,
        p.expires_at::text as expires_at,bp.email,bp.display_name
      from bridge_opportunity_participants p
      join bridge_profiles bp on bp.user_id=p.participant_user_id
      order by p.created_at desc limit 500`;
    return { opportunities, participants };
  });

export const searchEligibleOpportunityParticipants = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ participantClass: z.enum(["BUYER","INVESTOR"]), search: z.string().trim().max(120).default("") }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const pattern = `%${data.search}%`;
    const rows = await sql<{user_id:string;email:string;display_name:string|null;account_type:string}>`
      select user_id,email,display_name,account_type
      from bridge_profiles
      where account_type=${data.participantClass.toLowerCase()}
        and email_verified=true and internal_role is null
        and (${data.search}='' or email ilike ${pattern} or display_name ilike ${pattern})
      order by display_name,email limit 30`;
    return { participants: rows };
  });




export const listMyOpportunityAgreements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ enquiryId: id }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const [thread] = await sql<{
      id:string; owner_user_id:string; participant_user_id:string; participant_class:string;
      grant_status:string; expires_at:string|null; owner_organization_id:string|null;
    }>`
      select e.id,o.owner_user_id,e.participant_user_id,e.participant_class,p.grant_status,
        p.expires_at::text as expires_at,t.owner_organization_id
      from bridge_opportunity_enquiries e
      join bridge_commercial_opportunities o on o.id=e.opportunity_id
      join bridge_titles t on t.id=o.source_title_id
      join bridge_opportunity_participants p on p.id=e.participant_id
      where e.id=${data.enquiryId}`;
    if (!thread) throw new Error("Not found");
    const isParticipant = thread.participant_user_id === actor.userId &&
      actor.accountType === thread.participant_class.toLowerCase() && thread.grant_status === "ACTIVE" &&
      (!thread.expires_at || new Date(thread.expires_at) > new Date());
    let studioManager = false;
    if (actor.accountType === "studio" && actor.organizationId && actor.organizationId === thread.owner_organization_id) {
      const membership = await sql<{ membership_role:string }>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' limit 1`;
      studioManager = ["owner","admin"].includes(membership[0]?.membership_role ?? "");
    }
    if (actor.userId !== thread.owner_user_id && !isParticipant && !studioManager) throw new Error("Not found");
    const rows = await sql<AgreementListRow>`
      select a.id,a.version,a.agreement_status,a.terms::text as terms_json,a.document_reference,
        a.created_at::text as created_at,
        coalesce((select jsonb_agg(jsonb_build_object('party',s.signatory_party,'status',s.signature_status,'name',s.signatory_name)
          order by s.signatory_party) from bridge_opportunity_agreement_signatories s where s.agreement_id=a.id),'[]'::jsonb)::text as signatures_json
      from bridge_opportunity_agreements a
      where a.enquiry_id=${data.enquiryId}
      order by a.version desc`;
    const agreements = rows.map(row => ({
      id:row.id,version:row.version,agreement_status:row.agreement_status,
      terms:JSON.parse(row.terms_json) as JsonValue,document_reference:row.document_reference,
      created_at:row.created_at,signatures:JSON.parse(row.signatures_json) as Array<{party:string;status:string;name:string}>
    }));
    return { agreements };
  });

export const listLegalOpportunityAgreements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireLegalReviewer(actor);
    const sql = await getSql();
    const rows = await sql<{
      id:string; opportunity_id:string; enquiry_id:string; version:number; agreement_status:string;
      terms_json:string; document_reference:string|null; created_by:string; created_at:string;
      title_name:string; owner_user_id:string;
    }>`
      select a.id,a.opportunity_id,a.enquiry_id,a.version,a.agreement_status,a.terms::text as terms_json,
        a.document_reference,a.created_by,a.created_at::text as created_at,t.name as title_name,o.owner_user_id
      from bridge_opportunity_agreements a
      join bridge_commercial_opportunities o on o.id=a.opportunity_id
      join bridge_titles t on t.id=o.source_title_id
      join bridge_opportunity_enquiries e on e.id=a.enquiry_id
      where a.agreement_status='LEGAL_REVIEW' and a.created_by<>${actor.userId}
        and o.owner_user_id<>${actor.userId} and e.participant_user_id<>${actor.userId}
        and (${actor.organizationId ?? null}::uuid is null or t.owner_organization_id is distinct from ${actor.organizationId ?? null}::uuid)
      order by a.created_at asc limit 100`;
    const agreements = rows.map(row => ({
      id:row.id,opportunity_id:row.opportunity_id,enquiry_id:row.enquiry_id,version:row.version,
      agreement_status:row.agreement_status,terms:JSON.parse(row.terms_json) as JsonValue,
      document_reference:row.document_reference,created_by:row.created_by,created_at:row.created_at,
      title_name:row.title_name,owner_user_id:row.owner_user_id
    }));
    return { agreements };
  });

export const listCommercialAgreementAdminQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const agreements = await sql<{
      id:string; enquiry_id:string; version:number; agreement_status:string; created_at:string; title_name:string;
      owner_user_id:string; participant_user_id:string; participant_class:string; signatory_count:number; signed_count:number;
    }>`
      select a.id,a.enquiry_id,a.version,a.agreement_status,a.created_at::text as created_at,t.name as title_name,
        o.owner_user_id,e.participant_user_id,e.participant_class,
        (select count(*)::int from bridge_opportunity_agreement_signatories s where s.agreement_id=a.id) as signatory_count,
        (select count(*)::int from bridge_opportunity_agreement_signatories s where s.agreement_id=a.id and s.signature_status='SIGNED') as signed_count
      from bridge_opportunity_agreements a
      join bridge_commercial_opportunities o on o.id=a.opportunity_id
      join bridge_titles t on t.id=o.source_title_id
      join bridge_opportunity_enquiries e on e.id=a.enquiry_id
      where a.agreement_status in ('DRAFT','LEGAL_APPROVED')
      order by a.created_at asc limit 100`;
    return { agreements };
  });

const investorEligibilityInput = z.object({
  opportunityId: id,
  eligibilityStatus: z.enum(["APPROVED","REJECTED"]),
  evidenceReference: z.string().trim().min(8).max(500).refine(privateObjectKey,"Use a private evidence object key"),
  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  evidenceByteSize: z.number().int().positive(),
  note: z.string().trim().min(8).max(4000),
});

export const reviewOpportunityInvestorEligibility = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(investorEligibilityInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireLegalReviewer(actor);
    const { verifyObjectSha256 } = await import("./oci-object-storage.server");
    const verifiedEvidence = await verifyObjectSha256(data.evidenceReference,data.evidenceSha256,data.evidenceByteSize);
    if (!verifiedEvidence.verified || !verifiedEvidence.byteSize || !verifiedEvidence.etag) {
      throw new Error("Investor eligibility evidence could not be verified in OCI");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id:string; owner_user_id:string; title_owner_user_id:string; owner_organization_id:string|null }>`
        select o.id,o.owner_user_id,t.owner_user_id as title_owner_user_id,t.owner_organization_id
        from bridge_commercial_opportunities o
        join bridge_titles t on t.id=o.source_title_id
        where o.id=${data.opportunityId} for update`;
      if (!row || actor.userId===row.owner_user_id || actor.userId===row.title_owner_user_id) {
        throw new Error("Independent Legal investor eligibility review is required");
      }
      if (row.owner_organization_id) {
        const [sameOrganization] = await tx<{ member:boolean }>`
          select exists(select 1 from bridge_organization_memberships
            where organization_id=${row.owner_organization_id}::uuid
              and user_id=${actor.userId} and status='active') as member`;
        if (sameOrganization?.member) throw new Error("Legal Reviewer must be independent of the opportunity owner organization");
      }
      const [review] = await tx<{ id:string }>`
        insert into bridge_opportunity_investor_eligibility_reviews
          (opportunity_id,eligibility_status,evidence_reference,evidence_byte_size,evidence_etag,evidence_sha256,reviewer_user_id,reviewer_note)
        values(${row.id},${data.eligibilityStatus},${data.evidenceReference},${verifiedEvidence.byteSize},
          ${verifiedEvidence.etag},${verifiedEvidence.sha256},${actor.userId},${data.note})
        returning id`;
      await writeAudit({actorUserId:actor.userId,action:"opportunity.investor_eligibility_review",
        entityType:"bridge_commercial_opportunity",entityId:row.id,
        metadata:{eligibilityStatus:data.eligibilityStatus,reviewId:review.id}},tx);
      return { reviewId:review.id,eligibilityStatus:data.eligibilityStatus };
    });
  });

export const listOpportunityInvestorEligibilityQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireLegalReviewer(actor);
    const sql = await getSql();
    const opportunities = await sql<{
      id:string; opportunity_kind:string; title_name:string; owner_user_id:string;
      latest_status:string|null; reviewed_at:string|null;
    }>`
      select o.id,o.opportunity_kind,t.name as title_name,o.owner_user_id,
        latest.eligibility_status as latest_status,latest.reviewed_at::text as reviewed_at
      from bridge_commercial_opportunities o
      join bridge_titles t on t.id=o.source_title_id
      left join lateral (
        select r.eligibility_status,r.reviewed_at
        from bridge_opportunity_investor_eligibility_reviews r
        where r.opportunity_id=o.id order by r.reviewed_at desc,r.id desc limit 1
      ) latest on true
      where latest.eligibility_status is distinct from 'APPROVED'
        and o.publication_state not in ('CLOSED','WITHDRAWN')
        and o.owner_user_id<>${actor.userId}
        and t.owner_user_id<>${actor.userId}
        and (${actor.organizationId ?? null}::uuid is null or t.owner_organization_id is distinct from ${actor.organizationId ?? null}::uuid)
      order by o.created_at asc limit 100`;
    return { opportunities };
  });

const sourceClearanceInput = z.object({
  opportunityId: id,
  rightsStatus: z.enum(["APPROVED","REJECTED"]),
  legalStatus: z.enum(["APPROVED","REJECTED"]),
  evidenceReference: z.string().trim().min(8).max(500).refine(privateObjectKey,"Use a private evidence object key"),
  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  evidenceByteSize: z.number().int().positive(),
  note: z.string().trim().min(8).max(4000),
});

export const reviewOpportunitySourceClearance = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(sourceClearanceInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer permission required");
    assertPermission(actor,"title.rights_review");
    const { verifyObjectSha256 } = await import("./oci-object-storage.server");
    const verifiedEvidence = await verifyObjectSha256(data.evidenceReference,data.evidenceSha256,data.evidenceByteSize);
    if (!verifiedEvidence.verified || !verifiedEvidence.byteSize || !verifiedEvidence.etag) {
      throw new Error("Source rights evidence could not be verified in OCI");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; owner_user_id: string; owner_organization_id: string | null; opportunity_kind: string; curation_status: string; introduced_to_buyers_at: Date | null }>`
        select o.id,o.owner_user_id,t.owner_organization_id,o.opportunity_kind,sc.curation_status,sc.introduced_to_buyers_at
        from bridge_commercial_opportunities o join bridge_titles t on t.id=o.source_title_id
        join bridge_story_concept_submissions sc on sc.title_id=o.source_title_id
        where o.id=${data.opportunityId} for update`;
      if (!row || row.opportunity_kind !== "STORY_CONCEPT" ||
        row.curation_status !== "INTRODUCED_TO_BUYERS" || !row.introduced_to_buyers_at ||
        row.owner_user_id === actor.userId || (actor.organizationId && row.owner_organization_id === actor.organizationId)) throw new Error("Independent Legal clearance is not eligible");
      const [review] = await tx<{ id: string }>`
        insert into bridge_opportunity_source_clearance_reviews
          (opportunity_id,rights_status,legal_status,evidence_reference,evidence_byte_size,evidence_etag,evidence_sha256,reviewer_user_id,reviewer_note)
        values(${row.id},${data.rightsStatus},${data.legalStatus},${data.evidenceReference},${verifiedEvidence.byteSize},${verifiedEvidence.etag},${verifiedEvidence.sha256},${actor.userId},${data.note})
        returning id`;
      await writeAudit({actorUserId:actor.userId,action:"opportunity.source_legal_clearance",
        entityType:"bridge_commercial_opportunity",entityId:row.id,
        metadata:{rightsStatus:data.rightsStatus,legalStatus:data.legalStatus,reviewId:review.id}},tx);
      return { reviewId: review.id, rightsStatus: data.rightsStatus, legalStatus: data.legalStatus };
    });
  });

export const listOpportunitySourceClearanceQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer permission required");
    assertPermission(actor,"title.rights_review");
    const sql = await getSql();
    const opportunities = await sql<{
      id:string; owner_user_id:string; title_name:string; curation_status:string; introduced_to_buyers_at:string;
      rights_status:string|null; legal_status:string|null; evidence_reference:string|null; reviewed_at:string|null;
    }>`
      select o.id,o.owner_user_id,t.name as title_name,sc.curation_status,
        sc.introduced_to_buyers_at::text as introduced_to_buyers_at,
        latest.rights_status,latest.legal_status,latest.evidence_reference,latest.reviewed_at::text as reviewed_at
      from bridge_commercial_opportunities o
      join bridge_titles t on t.id=o.source_title_id
      join bridge_story_concept_submissions sc on sc.title_id=o.source_title_id
      left join lateral (
        select r.rights_status,r.legal_status,r.evidence_reference,r.reviewed_at
        from bridge_opportunity_source_clearance_reviews r
        where r.opportunity_id=o.id order by r.reviewed_at desc limit 1
      ) latest on true
      where o.opportunity_kind='STORY_CONCEPT' and sc.curation_status='INTRODUCED_TO_BUYERS'
        and o.owner_user_id<>${actor.userId}
        and (${actor.organizationId ?? null}::uuid is null or t.owner_organization_id is distinct from ${actor.organizationId ?? null}::uuid)
      order by sc.introduced_to_buyers_at asc limit 100`;
    return { opportunities };
  });

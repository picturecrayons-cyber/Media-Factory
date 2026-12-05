import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, type Actor } from "./rbac";
import { writeAudit } from "./audit";

type OpportunityType = "FINISHED_FILM" | "STORY_CONCEPT";
type ParticipantType = "BUYER" | "INVESTOR";

function requireInternalCommercialOperator(actor: Actor) {
  if (!actor.emailVerified || !["admin", "super_admin"].includes(actor.internalRole ?? "")) {
    throw new Error("Forbidden");
  }
  assertPermission(actor, "title.negotiate");
}

async function requireParticipant(tx: Sql, actor: Actor, opportunityId: string, type?: ParticipantType) {
  if (!actor.emailVerified || !["buyer", "investor"].includes(actor.accountType)) {
    throw new Error("Forbidden");
  }
  if (type && actor.accountType !== type.toLowerCase()) throw new Error("Forbidden");
  const [row] = await tx<{
    id: string;
    participant_type: ParticipantType;
    access_status: string;
    expires_at: Date | string | null;
    opportunity_status: string;
  }>`select p.id,p.participant_type,p.access_status,p.expires_at,o.status as opportunity_status
    from bridge_commercial_participants p
    join bridge_commercial_opportunities o on o.id=p.opportunity_id
    where p.opportunity_id=${opportunityId} and p.user_id=${actor.userId}
      and p.participant_type=${actor.accountType.toUpperCase()} and p.access_status='ACTIVE'
      and (p.expires_at is null or p.expires_at>now())
    limit 1`;
  if (!row) throw new Error("Opportunity access is not active");
  return row;
}

async function appendEvent(
  tx: Sql,
  input: { opportunityId: string; participantId?: string | null; offerId?: string | null; eventType: string; actorUserId: string; data?: Record<string, unknown> },
) {
  await tx`insert into bridge_commercial_negotiation_events
    (opportunity_id,participant_id,offer_id,event_type,actor_user_id,event_data)
    values (${input.opportunityId},${input.participantId ?? null},${input.offerId ?? null},
      ${input.eventType},${input.actorUserId},${JSON.stringify(input.data ?? {})}::jsonb)`;
}

const opportunityInput = z.discriminatedUnion("opportunityType", [
  z.object({ opportunityType: z.literal("FINISHED_FILM"), sourceId: z.string().min(8).max(128), summary: z.string().max(4000).default("") }),
  z.object({ opportunityType: z.literal("STORY_CONCEPT"), sourceId: z.string().uuid(), summary: z.string().max(4000).default("") }),
]);

export const createCommercialOpportunity = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(opportunityInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      let ownerUserId: string;
      let ownerOrganizationId: string | null;
      if (data.opportunityType === "FINISHED_FILM") {
        const [title] = await tx<{ owner_user_id: string; owner_organization_id: string | null; status: string }>`
          select owner_user_id,owner_organization_id,status from bridge_titles where id=${data.sourceId} for update`;
        if (!title || title.status !== "LIVE_FOR_BUYERS") throw new Error("Finished film is not cleared for buyer opportunities");
        ownerUserId = title.owner_user_id;
        ownerOrganizationId = title.owner_organization_id;
      } else {
        const [concept] = await tx<{ title_id: string; curation_status: string; legal_status: string; editorial_status: string; fee_certified_at: Date | null }>`
          select title_id,curation_status,legal_status,editorial_status,fee_certified_at
          from bridge_story_concept_submissions where id=${data.sourceId} for update`;
        if (!concept || concept.curation_status !== "INTRODUCED_TO_BUYERS" ||
          concept.legal_status !== "APPROVED" || concept.editorial_status !== "APPROVED" || !concept.fee_certified_at) {
          throw new Error("Story / Concept has not passed curation, Legal, editorial and fee gates");
        }
        const [title] = await tx<{ owner_user_id: string; owner_organization_id: string | null }>`
          select owner_user_id,owner_organization_id from bridge_titles where id=${concept.title_id}`;
        if (!title) throw new Error("Canonical Story / Concept title is missing");
        ownerUserId = title.owner_user_id;
        ownerOrganizationId = title.owner_organization_id;
      }
      const [created] = await tx<{ id: string }>`
        insert into bridge_commercial_opportunities
          (opportunity_type,title_id,story_concept_submission_id,owner_user_id,owner_organization_id,status,commercial_summary,created_by)
        values (${data.opportunityType},
          ${data.opportunityType === "FINISHED_FILM" ? data.sourceId : null},
          ${data.opportunityType === "STORY_CONCEPT" ? data.sourceId : null},
          ${ownerUserId},${ownerOrganizationId},'OPEN',${data.summary},${actor.userId})
        returning id`;
      await appendEvent(tx,{opportunityId:created.id,eventType:"OPPORTUNITY_OPENED",actorUserId:actor.userId});
      await writeAudit({actorUserId:actor.userId,action:"commercial.opportunity.open",entityType:"bridge_commercial_opportunity",entityId:created.id,metadata:{opportunityType:data.opportunityType}},tx);
      return { opportunityId: created.id };
    });
  });

const inviteInput = z.object({
  opportunityId: z.string().uuid(),
  participantType: z.enum(["BUYER","INVESTOR"]),
  userId: z.string().min(1).max(128),
  organizationId: z.string().uuid().optional(),
  expiresAt: z.string().datetime().optional(),
});
export const inviteCommercialParticipant = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(inviteInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    if (data.expiresAt && new Date(data.expiresAt) <= new Date()) throw new Error("Invitation expiry must be in the future");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [op] = await tx<{ id: string; status: string; owner_user_id: string }>`
        select id,status,owner_user_id from bridge_commercial_opportunities where id=${data.opportunityId} for update`;
      if (!op || op.status !== "OPEN") throw new Error("Opportunity is not open");
      const [profile] = await tx<{ account_type: string; email_verified: boolean; organization_id: string | null }>`
        select account_type,email_verified,organization_id from bridge_profiles where user_id=${data.userId}`;
      if (!profile || profile.account_type !== data.participantType.toLowerCase() || !profile.email_verified) {
        throw new Error("Participant must have a verified matching Buyer or Investor account");
      }
      if (data.organizationId && profile.organization_id !== data.organizationId) throw new Error("Participant organization mismatch");
      const [participant] = await tx<{ id: string }>`
        insert into bridge_commercial_participants
          (opportunity_id,participant_type,user_id,organization_id,access_status,permissions,invited_by,expires_at)
        values (${data.opportunityId},${data.participantType},${data.userId},${data.organizationId ?? null},
          'INVITED',array['OPPORTUNITY_READ','ENQUIRY_CREATE','OFFER_CREATE'],${actor.userId},${data.expiresAt ?? null})
        returning id`;
      await appendEvent(tx,{opportunityId:data.opportunityId,participantId:participant.id,eventType:"PARTICIPANT_INVITED",actorUserId:actor.userId,data:{participantType:data.participantType}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.participant.invite",entityType:"bridge_commercial_participant",entityId:participant.id,metadata:{participantType:data.participantType}},tx);
      return { participantId: participant.id };
    });
  });

const acceptInput = z.object({ participantId: z.string().uuid() });
export const acceptCommercialInvitation = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(acceptInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!["buyer","investor"].includes(actor.accountType)) throw new Error("Forbidden");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; participant_type: string; access_status: string; expires_at: Date | null }>`
        select id,opportunity_id,participant_type,access_status,expires_at from bridge_commercial_participants
        where id=${data.participantId} and user_id=${actor.userId} for update`;
      if (!row || row.participant_type !== actor.accountType.toUpperCase() || row.access_status !== "INVITED" ||
        (row.expires_at && new Date(row.expires_at) <= new Date())) throw new Error("Invitation is not valid");
      await tx`update bridge_commercial_participants set access_status='ACTIVE',accepted_at=now(),updated_at=now() where id=${row.id}`;
      await appendEvent(tx,{opportunityId:row.opportunity_id,participantId:row.id,eventType:"PARTICIPANT_ACTIVATED",actorUserId:actor.userId});
      await writeAudit({actorUserId:actor.userId,action:"commercial.participant.accept",entityType:"bridge_commercial_participant",entityId:row.id},tx);
      return { accepted: true };
    });
  });

const enquiryInput = z.object({ opportunityId: z.string().uuid(), message: z.string().trim().min(1).max(8000) });
export const submitCommercialEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(enquiryInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const participant = await requireParticipant(tx,actor,data.opportunityId);
      if (participant.opportunity_status !== "OPEN") throw new Error("Opportunity is not open");
      const [enquiry] = await tx<{ id: string }>`
        insert into bridge_commercial_enquiries(opportunity_id,participant_id,message,submitted_by)
        values (${data.opportunityId},${participant.id},${data.message},${actor.userId}) returning id`;
      await appendEvent(tx,{opportunityId:data.opportunityId,participantId:participant.id,eventType:"ENQUIRY_SUBMITTED",actorUserId:actor.userId,data:{enquiryId:enquiry.id}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.enquiry.submit",entityType:"bridge_commercial_enquiry",entityId:enquiry.id},tx);
      return { enquiryId: enquiry.id };
    });
  });

const offerInput = z.object({
  opportunityId: z.string().uuid(),
  enquiryId: z.string().uuid().optional(),
  parentOfferId: z.string().uuid().optional(),
  offerKind: z.enum(["INITIAL","COUNTER","REVISION"]),
  counterpartyParticipantId: z.string().uuid().optional(),
  terms: z.record(z.string(),z.unknown()),
});
export const submitCommercialOffer = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(offerInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [op] = await tx<{ id: string; owner_user_id: string; status: string }>`
        select id,owner_user_id,status from bridge_commercial_opportunities where id=${data.opportunityId} for update`;
      if (!op || op.status !== "OPEN") throw new Error("Opportunity is not open");
      const isOwner = op.owner_user_id === actor.userId;
      const participant = isOwner ? null : await requireParticipant(tx,actor,data.opportunityId);
      if (!isOwner && !participant) throw new Error("Opportunity access is not active");
      let counterpartyParticipantId: string | null = null;
      if (isOwner) {
        if (!data.counterpartyParticipantId) throw new Error("Owner offers must target one authorized participant");
        const [target] = await tx<{ id: string }>`
          select id from bridge_commercial_participants where id=${data.counterpartyParticipantId}
            and opportunity_id=${data.opportunityId} and access_status='ACTIVE'
            and (expires_at is null or expires_at>now()) for update`;
        if (!target) throw new Error("Target participant is not active for this opportunity");
        counterpartyParticipantId = target.id;
      } else if (data.counterpartyParticipantId) {
        throw new Error("Participants cannot choose another participant as the offer recipient");
      }
      if (data.offerKind === "COUNTER" && !data.parentOfferId) throw new Error("Counteroffer must reference the prior offer");
      if (data.parentOfferId) {
        const [parent] = await tx<{ opportunity_id: string; status: string; submitted_by: string }>`
          select opportunity_id,status,submitted_by from bridge_commercial_offers where id=${data.parentOfferId} for update`;
        if (!parent || parent.opportunity_id !== data.opportunityId || parent.status !== "SUBMITTED" ||
          parent.submitted_by === actor.userId) throw new Error("Counteroffer target is not eligible");
      }
      if (data.enquiryId) {
        const [enquiry] = await tx<{ opportunity_id: string; participant_id: string }>`
          select opportunity_id,participant_id from bridge_commercial_enquiries where id=${data.enquiryId}`;
        if (!enquiry || enquiry.opportunity_id !== data.opportunityId ||
          (participant && enquiry.participant_id !== participant.id) || (isOwner && !enquiry.participant_id)) {
          throw new Error("Enquiry scope mismatch");
        }
      }
      const [version] = await tx<{ next_version: number }>`
        select coalesce(max(offer_version),0)+1 as next_version from bridge_commercial_offers
        where opportunity_id=${data.opportunityId}`;
      const [offer] = await tx<{ id: string }>`
        insert into bridge_commercial_offers
          (opportunity_id,participant_id,counterparty_participant_id,submitter_role,enquiry_id,parent_offer_id,offer_version,offer_kind,terms,submitted_by)
        values (${data.opportunityId},${participant?.id ?? null},${counterpartyParticipantId},${isOwner ? "OWNER" : "PARTICIPANT"},
          ${data.enquiryId ?? null},${data.parentOfferId ?? null},${version.next_version},
          ${data.offerKind},${JSON.stringify(data.terms)}::jsonb,${actor.userId}) returning id`;
      if (data.parentOfferId) await tx`update bridge_commercial_offers set status='COUNTERED' where id=${data.parentOfferId}`;
      await appendEvent(tx,{opportunityId:data.opportunityId,participantId:participant?.id ?? null,offerId:offer.id,
        eventType:data.offerKind === "COUNTER" ? "COUNTEROFFER_SUBMITTED" : "OFFER_SUBMITTED",
        actorUserId:actor.userId,data:{offerVersion:version.next_version,submitterRole:isOwner ? "OWNER" : "PARTICIPANT"}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.offer.submit",entityType:"bridge_commercial_offer",entityId:offer.id,metadata:{offerKind:data.offerKind}},tx);
      return { offerId: offer.id, offerVersion: version.next_version };
    });
  });

const respondInput = z.object({ offerId: z.string().uuid(), decision: z.enum(["ACCEPT_IN_PRINCIPLE","DECLINE"]), note: z.string().trim().min(1).max(2000) });
export const respondToCommercialOffer = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(respondInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [offer] = await tx<{ id: string; opportunity_id: string; participant_id: string | null; counterparty_participant_id: string | null; submitter_role: string; submitted_by: string; status: string }>`
        select id,opportunity_id,participant_id,counterparty_participant_id,submitter_role,submitted_by,status
        from bridge_commercial_offers where id=${data.offerId} for update`;
      if (!offer || offer.submitted_by === actor.userId || offer.status !== "SUBMITTED") throw new Error("Offer cannot be responded to by this account");
      const [op] = await tx<{ owner_user_id: string }>`select owner_user_id from bridge_commercial_opportunities where id=${offer.opportunity_id}`;
      const isOwner = op?.owner_user_id === actor.userId;
      let participant: Awaited<ReturnType<typeof requireParticipant>> | null = null;
      if (offer.submitter_role === "PARTICIPANT") {
        if (!isOwner) throw new Error("Only the opportunity owner may respond to a participant offer");
      } else {
        if (isOwner) throw new Error("Offer response must come from the invited counterparty");
        participant = await requireParticipant(tx,actor,offer.opportunity_id);
        if (participant.id !== offer.counterparty_participant_id) throw new Error("Offer is addressed to a different participant");
      }
      const status = data.decision === "ACCEPT_IN_PRINCIPLE" ? "ACCEPTED_IN_PRINCIPLE" : "DECLINED";
      await tx`update bridge_commercial_offers set status=${status},responded_by=${actor.userId},responded_at=now(),response_note=${data.note} where id=${offer.id}`;
      await appendEvent(tx,{opportunityId:offer.opportunity_id,participantId:participant?.id ?? offer.participant_id,offerId:offer.id,
        eventType:data.decision === "ACCEPT_IN_PRINCIPLE" ? "OFFER_ACCEPTED_IN_PRINCIPLE" : "OFFER_DECLINED",
        actorUserId:actor.userId,data:{note:data.note}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.offer.respond",entityType:"bridge_commercial_offer",entityId:offer.id,metadata:{decision:data.decision}},tx);
      return { status };
    });
  });

export const listMyCommercialOpportunities = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!["buyer","investor"].includes(actor.accountType)) throw new Error("Forbidden");
    const sql = await getSql();
    const rows = await sql`
      select o.id,o.opportunity_type,o.title_id,o.story_concept_submission_id,o.status,o.currency,
        o.commercial_summary,p.id as participant_id,p.participant_type,p.access_status,p.expires_at,
        coalesce(t.name,ct.name) as opportunity_name
      from bridge_commercial_participants p
      join bridge_commercial_opportunities o on o.id=p.opportunity_id
      left join bridge_titles t on t.id=o.title_id
      left join bridge_story_concept_submissions sc on sc.id=o.story_concept_submission_id
      left join bridge_titles ct on ct.id=sc.title_id
      where p.user_id=${actor.userId} and p.participant_type=${actor.accountType.toUpperCase()}
        and p.access_status in ('INVITED','ACTIVE')
        and (p.expires_at is null or p.expires_at>now())
      order by o.updated_at desc
    `;
    return { opportunities: rows };
  });

const agreementInput = z.object({ opportunityId: z.string().uuid(), participantId: z.string().uuid(), acceptedOfferId: z.string().uuid(), terms: z.record(z.string(),z.unknown()) });
export const createCommercialAgreementDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(agreementInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [participant] = await tx<{ id: string; opportunity_id: string; access_status: string }>`
        select id,opportunity_id,access_status from bridge_commercial_participants where id=${data.participantId} for update`;
      const [offer] = await tx<{ id: string; opportunity_id: string; participant_id: string | null; counterparty_participant_id: string | null; submitter_role: string; status: string }>`
        select id,opportunity_id,participant_id,counterparty_participant_id,submitter_role,status from bridge_commercial_offers where id=${data.acceptedOfferId} for update`;
      if (!participant || participant.opportunity_id !== data.opportunityId || participant.access_status !== "ACTIVE" ||
        !offer || offer.opportunity_id !== data.opportunityId ||
        !(offer.participant_id === participant.id || (offer.counterparty_participant_id === participant.id && offer.submitter_role === "OWNER")) ||
        offer.status !== "ACCEPTED_IN_PRINCIPLE") throw new Error("Agreement requires an active counterparty and an accepted-in-principle offer");
      const [agreement] = await tx<{ id: string }>`
        insert into bridge_commercial_agreements(opportunity_id,participant_id,accepted_offer_id,created_by)
        values (${data.opportunityId},${data.participantId},${data.acceptedOfferId},${actor.userId}) returning id`;
      await tx`insert into bridge_commercial_agreement_versions(agreement_id,version_number,terms,created_by)
        values (${agreement.id},1,${JSON.stringify(data.terms)}::jsonb,${actor.userId})`;
      await appendEvent(tx,{opportunityId:data.opportunityId,participantId:data.participantId,eventType:"AGREEMENT_DRAFTED",actorUserId:actor.userId,data:{agreementId:agreement.id,version:1}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.agreement.draft",entityType:"bridge_commercial_agreement",entityId:agreement.id},tx);
      return { agreementId: agreement.id, version: 1 };
    });
  });

const legalSubmitInput = z.object({ agreementId: z.string().uuid(), version: z.number().int().positive() });
export const submitCommercialAgreementForLegal = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(legalSubmitInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ opportunity_id: string; id: string; legal_status: string }>`
        select a.opportunity_id,v.id,v.legal_status from bridge_commercial_agreements a
        join bridge_commercial_agreement_versions v on v.agreement_id=a.id
        where a.id=${data.agreementId} and v.version_number=${data.version} for update`;
      if (!row || row.legal_status !== "PENDING") throw new Error("Agreement version is not eligible for Legal review");
      await tx`update bridge_commercial_agreement_versions set legal_status='SUBMITTED' where id=${row.id}`;
      await tx`update bridge_commercial_agreements set status='LEGAL_REVIEW',current_version=${data.version},updated_at=now() where id=${data.agreementId}`;
      await appendEvent(tx,{opportunityId:row.opportunity_id,eventType:"AGREEMENT_SUBMITTED_FOR_LEGAL",actorUserId:actor.userId,data:{agreementId:data.agreementId,version:data.version}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.agreement.submit_legal",entityType:"bridge_commercial_agreement",entityId:data.agreementId},tx);
      return { submitted: true };
    });
  });

const legalDecisionInput = z.object({ agreementId: z.string().uuid(), version: z.number().int().positive(), decision: z.enum(["APPROVED","REJECTED"]), note: z.string().trim().min(8).max(4000) });
export const reviewCommercialAgreementLegal = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(legalDecisionInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (!["legal_reviewer","super_admin"].includes(actor.internalRole ?? "")) throw new Error("Legal reviewer permission required");
    assertPermission(actor,"title.rights_review");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; created_by: string; owner_user_id: string; legal_status: string }>`
        select v.id,a.opportunity_id,a.created_by,o.owner_user_id,v.legal_status
        from bridge_commercial_agreement_versions v
        join bridge_commercial_agreements a on a.id=v.agreement_id
        join bridge_commercial_opportunities o on o.id=a.opportunity_id
        where a.id=${data.agreementId} and v.version_number=${data.version} for update`;
      if (!row || row.legal_status !== "SUBMITTED" || row.created_by === actor.userId || row.owner_user_id === actor.userId) {
        throw new Error("Independent Legal review is required");
      }
      await tx`update bridge_commercial_agreement_versions set legal_status=${data.decision},
        legal_reviewer_user_id=${actor.userId},legal_reviewed_at=now() where id=${row.id}`;
      await tx`insert into bridge_commercial_legal_reviews(agreement_version_id,decision,reviewer_user_id,reviewer_note)
        values (${row.id},${data.decision},${actor.userId},${data.note})`;
      await tx`update bridge_commercial_agreements set status=${data.decision === "APPROVED" ? "LEGAL_APPROVED" : "LEGAL_REJECTED"},updated_at=now()
        where id=${data.agreementId}`;
      await appendEvent(tx,{opportunityId:row.opportunity_id,eventType:data.decision === "APPROVED" ? "LEGAL_APPROVED" : "LEGAL_REJECTED",
        actorUserId:actor.userId,data:{agreementId:data.agreementId,version:data.version}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.agreement.legal_review",entityType:"bridge_commercial_agreement",entityId:data.agreementId,metadata:{decision:data.decision}},tx);
      return { decision: data.decision };
    });
  });


const revokeParticipantInput = z.object({ participantId: z.string().uuid(), reason: z.string().trim().min(8).max(1000) });
export const revokeCommercialParticipant = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(revokeParticipantInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; opportunity_id: string; access_status: string }>`
        select id,opportunity_id,access_status from bridge_commercial_participants where id=${data.participantId} for update`;
      if (!row || !["INVITED","ACTIVE"].includes(row.access_status)) throw new Error("Participant access is not revocable in its current state");
      await tx`update bridge_commercial_participants set access_status='REVOKED',revoked_at=now(),updated_at=now() where id=${row.id}`;
      await appendEvent(tx,{opportunityId:row.opportunity_id,participantId:row.id,eventType:"PARTICIPANT_REVOKED",actorUserId:actor.userId,data:{reason:data.reason}});
      await writeAudit({actorUserId:actor.userId,action:"commercial.participant.revoke",entityType:"bridge_commercial_participant",entityId:row.id,metadata:{reason:data.reason}},tx);
      return { revoked: true };
    });
  });

const agreementVersionInput = z.object({ agreementId: z.string().uuid(), terms: z.record(z.string(),z.unknown()) });
export const createCommercialAgreementVersion = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(agreementVersionInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [agreement] = await tx<{ opportunity_id: string; status: string; current_version: number }>`
        select opportunity_id,status,current_version from bridge_commercial_agreements where id=${data.agreementId} for update`;
      if (!agreement || !["DRAFT","LEGAL_REJECTED"].includes(agreement.status)) {
        throw new Error("Only draft or Legal-rejected agreements can be revised");
      }
      const nextVersion = agreement.current_version + 1;
      await tx`insert into bridge_commercial_agreement_versions(agreement_id,version_number,terms,created_by)
        values (${data.agreementId},${nextVersion},${JSON.stringify(data.terms)}::jsonb,${actor.userId})`;
      await tx`update bridge_commercial_agreements set current_version=${nextVersion},status='DRAFT',updated_at=now() where id=${data.agreementId}`;
      await writeAudit({actorUserId:actor.userId,action:"commercial.agreement.version",entityType:"bridge_commercial_agreement",entityId:data.agreementId,metadata:{version:nextVersion}},tx);
      return { version: nextVersion };
    });
  });

const signatoryAssignmentInput = z.object({
  agreementId: z.string().uuid(),
  version: z.number().int().positive(),
  ownerSignatoryUserId: z.string().min(1).max(128),
});
export const assignCommercialSignatories = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(signatoryAssignmentInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    requireInternalCommercialOperator(actor);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ version_id: string; opportunity_id: string; owner_user_id: string; participant_id: string; participant_user_id: string; legal_status: string }>`
        select v.id as version_id,a.opportunity_id,o.owner_user_id,p.id as participant_id,p.user_id as participant_user_id,v.legal_status
        from bridge_commercial_agreements a
        join bridge_commercial_opportunities o on o.id=a.opportunity_id
        join bridge_commercial_participants p on p.id=a.participant_id
        join bridge_commercial_agreement_versions v on v.agreement_id=a.id
        where a.id=${data.agreementId} and v.version_number=${data.version} and p.access_status='ACTIVE'
        for update`;
      if (!row || row.legal_status !== "APPROVED" || row.owner_user_id !== data.ownerSignatoryUserId) {
        throw new Error("Legal-approved version and verified owner signatory are required");
      }
      const [ownerProfile] = await tx<{ user_id: string; email_verified: boolean }>`
        select user_id,email_verified from bridge_profiles where user_id=${data.ownerSignatoryUserId}`;
      const [participantProfile] = await tx<{ user_id: string; email_verified: boolean }>`
        select user_id,email_verified from bridge_profiles where user_id=${row.participant_user_id}`;
      if (!ownerProfile?.email_verified || !participantProfile?.email_verified) throw new Error("Both signatories must have verified Bridge accounts");
      await tx`insert into bridge_commercial_signatories
        (agreement_version_id,participant_id,signatory_party,signatory_user_id,signatory_name)
        select ${row.version_id},null,'OWNER',bp.user_id,bp.display_name from bridge_profiles bp
        where bp.user_id=${data.ownerSignatoryUserId}
        on conflict (agreement_version_id,signatory_user_id) do nothing`;
      await tx`insert into bridge_commercial_signatories
        (agreement_version_id,participant_id,signatory_party,signatory_user_id,signatory_name)
        select ${row.version_id},${row.participant_id},'PARTICIPANT',bp.user_id,bp.display_name from bridge_profiles bp
        where bp.user_id=${row.participant_user_id}
        on conflict (agreement_version_id,signatory_user_id) do nothing`;
      await tx`update bridge_commercial_agreements set status='SIGNING',updated_at=now() where id=${data.agreementId}`;
      await writeAudit({actorUserId:actor.userId,action:"commercial.agreement.signatories_assign",entityType:"bridge_commercial_agreement",entityId:data.agreementId,metadata:{version:data.version}},tx);
      return { assigned: true };
    });
  });

const signatureInput = z.object({
  signatoryId: z.string().uuid(),
  evidenceObjectKey: z.string().min(8).max(500).refine((v) => !/^https?:\/\//i.test(v) && !v.includes(".."), "Signature evidence must be a private object key"),
  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const signCommercialAgreement = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(signatureInput)
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [row] = await tx<{ id: string; agreement_id: string; opportunity_id: string; legal_status: string; signatory_status: string; signatory_user_id: string }>`
        select s.id,a.id as agreement_id,a.opportunity_id,v.legal_status,s.signature_status as signatory_status,s.signatory_user_id
        from bridge_commercial_signatories s
        join bridge_commercial_agreement_versions v on v.id=s.agreement_version_id
        join bridge_commercial_agreements a on a.id=v.agreement_id
        where s.id=${data.signatoryId} for update`;
      if (!row || row.signatory_user_id !== actor.userId || row.signatory_status !== "PENDING" || row.legal_status !== "APPROVED") {
        throw new Error("Only the assigned signatory can sign a Legal-approved agreement version");
      }
      await tx`update bridge_commercial_signatories set signature_status='SIGNED',signed_at=now(),
        signature_evidence_key=${data.evidenceObjectKey},signature_evidence_sha256=${data.evidenceSha256}
        where id=${data.signatoryId}`;
      const counts = await tx<{ total: number; signed: number; owner_signed: number; participant_signed: number }>`
        select count(*)::int as total,count(*) filter(where signature_status='SIGNED')::int as signed,
          count(*) filter(where signatory_party='OWNER' and signature_status='SIGNED')::int as owner_signed,
          count(*) filter(where signatory_party='PARTICIPANT' and signature_status='SIGNED')::int as participant_signed
        from bridge_commercial_signatories where agreement_version_id=(
          select agreement_version_id from bridge_commercial_signatories where id=${data.signatoryId})`;
      let executed = false;
      if (counts[0]?.total > 0 && counts[0].signed === counts[0].total && counts[0].owner_signed > 0 && counts[0].participant_signed > 0) {
        await tx`update bridge_commercial_agreements set status='EXECUTED',updated_at=now() where id=${row.agreement_id} and status='SIGNING'`;
        await appendEvent(tx,{opportunityId:row.opportunity_id,eventType:"AGREEMENT_EXECUTED",actorUserId:actor.userId,data:{agreementId:row.agreement_id}});
        executed = true;
      } else {
        await appendEvent(tx,{opportunityId:row.opportunity_id,eventType:"SIGNATURE_RECORDED",actorUserId:actor.userId,data:{agreementId:row.agreement_id}});
      }
      await writeAudit({actorUserId:actor.userId,action:"commercial.agreement.sign",entityType:"bridge_commercial_agreement",entityId:row.agreement_id,metadata:{executed}},tx);
      return { signed: true, executed };
    });
  });

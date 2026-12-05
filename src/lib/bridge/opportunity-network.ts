import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

const opportunityKind = z.enum(["STORY_CONCEPT", "FINISHED_FILM"]);
const participantClass = z.enum(["BUYER", "INVESTOR"]);
const idSchema = z.string().uuid();
type OpportunityEnquiryRow = {
  id:string; opportunity_id:string; participant_user_id:string; participant_class:string; message:string;
  owner_response:string|null; status:string; created_at:string; owner_user_id:string;
  owner_organization_id:string|null; title_name:string;
};

async function requireOpportunity(sql: Awaited<ReturnType<typeof getSql>>, id: string) {
  const rows = await sql<{
    id: string; opportunity_kind: string; source_title_id: string;
    owner_user_id: string; publication_state: string;
    buyer_visibility: boolean; investor_visibility: boolean;
  }>`select id, opportunity_kind, source_title_id, owner_user_id, publication_state,
            buyer_visibility, investor_visibility
     from public.bridge_commercial_opportunities where id = ${id} limit 1`;
  if (!rows[0]) throw new Error("Not found");
  return rows[0];
}

export const createCommercialOpportunity = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ sourceTitleId: z.string().min(8).max(160), kind: opportunityKind }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or Studio account required");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [source] = await tx<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; status: string; submission_type: string | null }>`
        select id,owner_user_id,owner_account_type,owner_organization_id,status,submission_type
        from bridge_titles where id=${data.sourceTitleId} for update`;
      if (!source) throw new Error("Not found");
      let studioManager = false;
      if (actor.accountType === "studio" && actor.organizationId) {
        const memberships = await tx<{ membership_role: string }>`
          select membership_role from bridge_organization_memberships
          where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' for update`;
        studioManager = ["owner","admin"].includes(memberships[0]?.membership_role ?? "");
      }
      const owns = source.owner_user_id === actor.userId ||
        (studioManager && source.owner_account_type === "studio" &&
          Boolean(actor.organizationId) && source.owner_organization_id === actor.organizationId);
      if (!owns) throw new Error("Forbidden");
      if (data.kind === "STORY_CONCEPT") {
        const [concept] = await tx<{ curation_status: string }>`
          select curation_status from bridge_story_concept_submissions
          where title_id=${source.id} for update`;
        if (!concept || !["APPROVED","INTRODUCED_TO_BUYERS"].includes(concept.curation_status)) {
          throw new Error("Story / Concept must pass curation before an opportunity draft can be created");
        }
      } else if (source.submission_type === "story_concept" || source.status !== "LIVE_FOR_BUYERS") {
        throw new Error("Finished Film must pass existing Bridge buyer-publication gates first");
      }
      const [created] = await tx<{ id: string }>`
        insert into bridge_commercial_opportunities
          (opportunity_kind,source_title_id,owner_user_id,created_by,updated_by)
        values(${data.kind},${source.id},${actor.userId},${actor.userId},${actor.userId}) returning id`;
      if (!created) throw new Error("Opportunity creation failed");
      await writeAudit({actorUserId:actor.userId,action:"commercial_opportunity.created",
        entityType:"bridge_commercial_opportunity",entityId:created.id,
        metadata:{kind:data.kind,sourceTitleId:source.id}},tx);
      return { opportunityId: created.id, state: "DRAFT" as const };
    });
  });

export const listMyCommercialOpportunities = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    if (actor.accountType === "studio") {
      if (!actor.organizationId) throw new Error("Studio organization membership required");
      const memberships = await sql<{ membership_role: string }>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' limit 1`;
      if (!["owner","admin"].includes(memberships[0]?.membership_role ?? "")) throw new Error("Studio owner or admin membership required");
    }
    const rows = await sql<{
      id: string; opportunity_kind: string; source_title_id: string; title_name: string;
      publication_state: string; buyer_visibility: boolean; investor_visibility: boolean; created_at: string;
    }>`
      select o.id, o.opportunity_kind, o.source_title_id, t.name as title_name,
             o.publication_state, o.buyer_visibility, o.investor_visibility, o.created_at::text as created_at
      from public.bridge_commercial_opportunities o
      join public.bridge_titles t on t.id = o.source_title_id
      where o.owner_user_id = ${actor.userId}
         or (t.owner_account_type = 'studio' and t.owner_organization_id is not null
             and t.owner_organization_id = ${actor.organizationId ?? null})
      order by o.created_at desc limit 100`;
    return { opportunities: rows };
  });

export const inviteOpportunityParticipant = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    opportunityId: idSchema,
    participantUserId: z.string().min(1).max(160),
    participantClass,
    expiresAt: z.string().datetime(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin invitation required");
    const expiryTime = Date.parse(data.expiresAt);
    if (!Number.isFinite(expiryTime) || expiryTime <= Date.now()) throw new Error("Invitation expiry must be a valid future timestamp");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [opportunity] = await tx<{ id: string; publication_state: string; buyer_visibility: boolean; investor_visibility: boolean }>`
        select id,publication_state,buyer_visibility,investor_visibility
        from bridge_commercial_opportunities where id=${data.opportunityId} for update`;
      if (!opportunity || ["CLOSED","WITHDRAWN"].includes(opportunity.publication_state)) throw new Error("Opportunity is not open for invitations");
      if (data.participantClass === "INVESTOR" && !opportunity.investor_visibility) throw new Error("Investor participation is not enabled");
      if (data.participantClass === "BUYER" && !opportunity.buyer_visibility) throw new Error("Buyer participation is not enabled");
      const [target] = await tx<{ user_id: string; account_type: string; internal_role: string | null; email_verified: boolean }>`
        select user_id,account_type,internal_role,email_verified from bridge_profiles where user_id=${data.participantUserId} for update`;
      if (!target || !target.email_verified || target.internal_role ||
        (data.participantClass === "BUYER" && target.account_type !== "buyer") ||
        (data.participantClass === "INVESTOR" && target.account_type !== "investor")) {
        throw new Error("Participant account type is not eligible");
      }
      await tx`update bridge_opportunity_participants set grant_status='EXPIRED'
        where opportunity_id=${opportunity.id} and participant_user_id=${target.user_id}
          and participant_class=${data.participantClass} and grant_status='ACTIVE'
          and expires_at is not null and expires_at<=now()`;
      const [grant] = await tx<{ id: string }>`
        insert into bridge_opportunity_participants
          (opportunity_id,participant_user_id,participant_class,granted_by,grant_source,expires_at)
        values(${opportunity.id},${target.user_id},${data.participantClass},${actor.userId},'SUPER_ADMIN_INVITE',${data.expiresAt ?? null})
        on conflict (opportunity_id,participant_user_id,participant_class) where grant_status='ACTIVE'
        do nothing returning id`;
      if (!grant) throw new Error("An active participant grant already exists");
      await tx`insert into bridge_commercial_network_audit
        (opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${opportunity.id},${actor.userId},'participant.invited','bridge_opportunity_participant',
          ${grant.id},${JSON.stringify({participantClass:data.participantClass})}::jsonb)`;
      return { participantGrantId: grant.id, status: "ACTIVE" as const };
    });
  });

export const submitOpportunityEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ opportunityId: idSchema, message: z.string().trim().min(1).max(10000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["buyer","investor"].includes(actor.accountType)) throw new Error("Buyer or Investor account required");
    const kind = actor.accountType === "buyer" ? "BUYER" : "INVESTOR";
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [grant] = await tx<{ id: string; opportunity_id: string }>`
        select p.id,p.opportunity_id from bridge_opportunity_participants p
        join bridge_commercial_opportunities o on o.id=p.opportunity_id
        where p.opportunity_id=${data.opportunityId} and p.participant_user_id=${actor.userId}
          and p.participant_class=${kind} and p.grant_status='ACTIVE'
          and (p.expires_at is null or p.expires_at>now())
          and o.publication_state not in ('CLOSED','WITHDRAWN')
          and ((${kind}='BUYER' and o.buyer_visibility) or (${kind}='INVESTOR' and o.investor_visibility))
          and public.bridge_commercial_opportunity_is_eligible(o.id,${kind})
        for update of p,o`;
      if (!grant) throw new Error("Not found");
      const [enquiry] = await tx<{ id: string }>`
        insert into bridge_opportunity_enquiries(opportunity_id,participant_id,participant_user_id,participant_class,message)
        values(${grant.opportunity_id},${grant.id},${actor.userId},${kind},${data.message}) returning id`;
      if (!enquiry) throw new Error("Enquiry creation failed");
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,actor_user_id,event_type,event_payload)
        values(${grant.opportunity_id},${enquiry.id},${actor.userId},'ENQUIRY_SUBMITTED','{}'::jsonb)`;
      await tx`insert into bridge_commercial_network_audit
        (opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${grant.opportunity_id},${actor.userId},'enquiry.submitted','bridge_opportunity_enquiry',
          ${enquiry.id},${JSON.stringify({participantClass:kind})}::jsonb)`;
      return { enquiryId: enquiry.id, status: "SUBMITTED" as const };
    });
  });

export const listMyOpportunityEnquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole && actor.internalRole !== "super_admin") throw new Error("Forbidden");
    const sql = await getSql();
    let studioOrganizationScope: string | null = null;
    if (actor.accountType === "studio" && actor.organizationId) {
      const memberships = await sql<{ membership_role: string }>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' limit 1`;
      if (["owner","admin"].includes(memberships[0]?.membership_role ?? "")) studioOrganizationScope = actor.organizationId;
    }
    const rows = actor.internalRole === "super_admin"
      ? await sql<OpportunityEnquiryRow>`
          select e.id,e.opportunity_id,e.participant_user_id,e.participant_class,e.message,e.owner_response,e.status,e.created_at::text as created_at,
            o.owner_user_id,t.owner_organization_id,t.name as title_name
          from public.bridge_opportunity_enquiries e
          join public.bridge_commercial_opportunities o on o.id=e.opportunity_id
          join public.bridge_opportunity_participants p on p.id=e.participant_id
          join public.bridge_titles t on t.id=o.source_title_id
          order by e.created_at desc limit 200`
      : await sql<OpportunityEnquiryRow>`
          select e.id,e.opportunity_id,e.participant_user_id,e.participant_class,e.message,e.owner_response,e.status,e.created_at::text as created_at,
            o.owner_user_id,t.owner_organization_id,t.name as title_name
          from public.bridge_opportunity_enquiries e
          join public.bridge_commercial_opportunities o on o.id=e.opportunity_id
          join public.bridge_opportunity_participants p on p.id=e.participant_id
          join public.bridge_titles t on t.id=o.source_title_id
          where (e.participant_user_id=${actor.userId} and p.grant_status='ACTIVE' and (p.expires_at is null or p.expires_at>now()))
             or o.owner_user_id=${actor.userId}
             or (t.owner_organization_id=${studioOrganizationScope}::uuid and ${studioOrganizationScope}::uuid is not null)
          order by e.created_at desc limit 200`;
    return { enquiries: rows };
  });

export const createOpportunityOffer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ enquiryId: idSchema, terms: z.record(z.string(), z.unknown()) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["buyer","investor"].includes(actor.accountType)) throw new Error("Participant account required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [enquiry] = await tx<{ id: string; opportunity_id: string; participant_id: string; participant_user_id: string; participant_class: string; publication_state: string; buyer_visibility: boolean; investor_visibility: boolean }>`
        select e.id,e.opportunity_id,e.participant_id,e.participant_user_id,e.participant_class,
          o.publication_state,o.buyer_visibility,o.investor_visibility
        from bridge_opportunity_enquiries e
        join bridge_opportunity_participants p on p.id=e.participant_id
        join bridge_commercial_opportunities o on o.id=e.opportunity_id
        where e.id=${data.enquiryId} and e.participant_user_id=${actor.userId}
          and e.participant_class=${actor.accountType === "buyer" ? "BUYER" : "INVESTOR"}
          and p.grant_status='ACTIVE' and (p.expires_at is null or p.expires_at>now())
          and o.publication_state not in ('CLOSED','WITHDRAWN')
          and ((e.participant_class='BUYER' and o.buyer_visibility) or (e.participant_class='INVESTOR' and o.investor_visibility))
          and public.bridge_commercial_opportunity_is_eligible(o.id,e.participant_class)
        for update of e,p,o`;
      if (!enquiry) throw new Error("Not found");
      const [version] = await tx<{ next_version: number }>`
        select coalesce(max(version),0)+1 as next_version from bridge_opportunity_offers where enquiry_id=${enquiry.id}`;
      const [offer] = await tx<{ id: string }>`
        insert into bridge_opportunity_offers
          (opportunity_id,enquiry_id,participant_id,proposer_user_id,proposer_role,version,terms)
        values(${enquiry.opportunity_id},${enquiry.id},${enquiry.participant_id},${actor.userId},
          'PARTICIPANT',${version.next_version},${JSON.stringify(data.terms)}::jsonb) returning id`;
      if (!offer) throw new Error("Offer creation failed");
      await tx`insert into bridge_opportunity_negotiation_events
        (opportunity_id,enquiry_id,offer_id,actor_user_id,event_type,event_payload)
        values(${enquiry.opportunity_id},${enquiry.id},${offer.id},${actor.userId},
          ${version.next_version === 1 ? "OFFER_SUBMITTED" : "COUNTEROFFER_SUBMITTED"},
          ${JSON.stringify({version:version.next_version})}::jsonb)`;
      await tx`insert into bridge_commercial_network_audit
        (opportunity_id,actor_user_id,action,entity_type,entity_id,metadata)
        values(${enquiry.opportunity_id},${actor.userId},'offer.submitted','bridge_opportunity_offer',
          ${offer.id},${JSON.stringify({version:version.next_version})}::jsonb)`;
      return { offerId: offer.id, version: version.next_version };
    });
  });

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
    const title = await sql<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null; status: string; submission_type: string | null }>`
      select id, owner_user_id, owner_account_type, owner_organization_id, status, submission_type
      from public.bridge_titles where id = ${data.sourceTitleId} limit 1`;
    const source = title[0];
    if (!source) throw new Error("Not found");
    let studioManager = false;
    if (actor.accountType === "studio" && actor.organizationId) {
      const memberships = await sql<{ membership_role: string }>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' limit 1`;
      studioManager = ["owner","admin"].includes(memberships[0]?.membership_role ?? "");
    }
    const owns = source.owner_user_id === actor.userId ||
      (studioManager && source.owner_account_type === "studio" &&
       Boolean(actor.organizationId) && source.owner_organization_id === actor.organizationId);
    if (!owns) throw new Error("Forbidden");

    if (data.kind === "STORY_CONCEPT") {
      const concept = await sql<{ curation_status: string }>`
        select curation_status from public.bridge_story_concept_submissions
        where title_id = ${source.id} limit 1`;
      if (!concept[0] || !["APPROVED", "INTRODUCED_TO_BUYERS"].includes(concept[0].curation_status)) {
        throw new Error("Story / Concept must pass curation before a commercial opportunity can be activated");
      }
    } else if (source.submission_type === "story_concept" || source.status !== "LIVE_FOR_BUYERS") {
      throw new Error("Finished Film must pass existing Bridge buyer-publication gates first");
    }

    const rows = await sql<{ id: string }>`
      insert into public.bridge_commercial_opportunities
        (opportunity_kind, source_title_id, owner_user_id, created_by, updated_by)
      values (${data.kind}, ${source.id}, ${actor.userId}, ${actor.userId}, ${actor.userId})
      returning id`;
    const id = rows[0]?.id;
    if (!id) throw new Error("Opportunity creation failed");
    await writeAudit({ actorUserId: actor.userId, action: "commercial_opportunity.created",
      entityType: "bridge_commercial_opportunity", entityId: id,
      metadata: { kind: data.kind, sourceTitleId: source.id } });
    return { opportunityId: id, state: "DRAFT" as const };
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
      publication_state: string; buyer_visibility: boolean; investor_visibility: boolean; created_at: string | Date;
    }>`
      select o.id, o.opportunity_kind, o.source_title_id, t.name as title_name,
             o.publication_state, o.buyer_visibility, o.investor_visibility, o.created_at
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
    expiresAt: z.string().datetime().optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin invitation required");
    const sql = await getSql();
    const opportunity = await requireOpportunity(sql, data.opportunityId);
    const profile = await sql<{ user_id: string; account_type: string; internal_role: string | null; email_verified: boolean }>`
      select user_id, account_type, internal_role, email_verified from public.bridge_profiles
      where user_id = ${data.participantUserId} limit 1`;
    const target = profile[0];
    if (!target || !target.email_verified || target.internal_role ||
        (data.participantClass === "BUYER" && target.account_type !== "buyer") ||
        (data.participantClass === "INVESTOR" && target.account_type !== "investor")) {
      throw new Error("Participant account type is not eligible");
    }
    if (["CLOSED","WITHDRAWN"].includes(opportunity.publication_state)) throw new Error("Opportunity is not open for invitations");
    if (data.expiresAt && new Date(data.expiresAt) <= new Date()) throw new Error("Invitation expiry must be in the future");
    if (data.participantClass === "INVESTOR" && !opportunity.investor_visibility) {
      throw new Error("Investor participation is not enabled for this opportunity");
    }
    if (data.participantClass === "BUYER" && !opportunity.buyer_visibility) {
      throw new Error("Buyer participation is not enabled for this opportunity");
    }
    const rows = await sql<{ id: string }>`
      insert into public.bridge_opportunity_participants
        (opportunity_id, participant_user_id, participant_class, granted_by, grant_source, expires_at)
      values (${opportunity.id}, ${target.user_id}, ${data.participantClass},
              ${actor.userId}, 'SUPER_ADMIN_INVITE', ${data.expiresAt ?? null})
      on conflict (opportunity_id, participant_user_id, participant_class)
        where grant_status = 'ACTIVE'
      do nothing returning id`;
    if (!rows[0]) throw new Error("An active participant grant already exists");
    await sql`
      insert into public.bridge_commercial_network_audit
        (opportunity_id, actor_user_id, action, entity_type, entity_id, metadata)
      values (${opportunity.id}, ${actor.userId}, 'participant.invited',
        'bridge_opportunity_participant', ${rows[0].id},
        ${JSON.stringify({ participantClass: data.participantClass })}::jsonb)`;
    return { participantGrantId: rows[0].id, status: "ACTIVE" as const };
  });

export const submitOpportunityEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    opportunityId: idSchema,
    message: z.string().trim().min(1).max(10000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["buyer", "investor"].includes(actor.accountType)) {
      throw new Error("Buyer or Investor account required");
    }
    const kind = actor.accountType === "buyer" ? "BUYER" : "INVESTOR";
    const sql = await getSql();
    const rows = await sql<{ id: string; opportunity_id: string }>`
      select p.id, p.opportunity_id
      from public.bridge_opportunity_participants p
      join public.bridge_commercial_opportunities o on o.id = p.opportunity_id
      join public.bridge_titles t on t.id = o.source_title_id
      where p.opportunity_id = ${data.opportunityId}
        and p.participant_user_id = ${actor.userId}
        and p.participant_class = ${kind}
        and p.grant_status = 'ACTIVE'
        and (p.expires_at is null or p.expires_at > now())
        and o.publication_state not in ('CLOSED','WITHDRAWN')
        and ((${kind} = 'BUYER' and o.buyer_visibility)
          or (${kind} = 'INVESTOR' and o.investor_visibility))
        and (
          (o.opportunity_kind = 'FINISHED_FILM' and t.status = 'LIVE_FOR_BUYERS')
          or (o.opportunity_kind = 'STORY_CONCEPT' and exists (
            select 1 from public.bridge_story_concept_submissions s
            where s.title_id = t.id
              and s.curation_status in ('APPROVED','INTRODUCED_TO_BUYERS')
              and s.legal_status = 'APPROVED'
              and s.editorial_status = 'APPROVED'
              and s.fee_certified_at is not null
              and s.rights_declaration_accepted_at is not null
          ))
        )
      limit 1`;
    const grant = rows[0];
    if (!grant) throw new Error("Not found");
    const created = await sql<{ id: string }>`
      insert into public.bridge_opportunity_enquiries
        (opportunity_id, participant_id, participant_user_id, participant_class, message)
      values (${grant.opportunity_id}, ${grant.id}, ${actor.userId}, ${kind}, ${data.message})
      returning id`;
    const enquiryId = created[0]?.id;
    if (!enquiryId) throw new Error("Enquiry creation failed");
    await sql`
      insert into public.bridge_opportunity_negotiation_events
        (opportunity_id, enquiry_id, actor_user_id, event_type, event_payload)
      values (${grant.opportunity_id}, ${enquiryId}, ${actor.userId},
        'ENQUIRY_SUBMITTED', '{}'::jsonb)`;
    await sql`
      insert into public.bridge_commercial_network_audit
        (opportunity_id, actor_user_id, action, entity_type, entity_id, metadata)
      values (${grant.opportunity_id}, ${actor.userId}, 'enquiry.submitted',
        'bridge_opportunity_enquiry', ${enquiryId},
        ${JSON.stringify({ participantClass: kind })}::jsonb)`;
    return { enquiryId, status: "SUBMITTED" as const };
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
      ? await sql`
          select e.id,e.opportunity_id,e.participant_user_id,e.participant_class,e.message,e.owner_response,e.status,e.created_at,
            o.owner_user_id,t.owner_organization_id,t.name as title_name
          from public.bridge_opportunity_enquiries e
          join public.bridge_commercial_opportunities o on o.id=e.opportunity_id
          join public.bridge_titles t on t.id=o.source_title_id
          order by e.created_at desc limit 200`
      : await sql`
          select e.id,e.opportunity_id,e.participant_user_id,e.participant_class,e.message,e.owner_response,e.status,e.created_at,
            o.owner_user_id,t.owner_organization_id,t.name as title_name
          from public.bridge_opportunity_enquiries e
          join public.bridge_commercial_opportunities o on o.id=e.opportunity_id
          join public.bridge_titles t on t.id=o.source_title_id
          where e.participant_user_id=${actor.userId}
             or o.owner_user_id=${actor.userId}
             or (t.owner_organization_id=${studioOrganizationScope}::uuid and ${studioOrganizationScope}::uuid is not null)
          order by e.created_at desc limit 200`;
    return { enquiries: rows };
  });

export const createOpportunityOffer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    enquiryId: idSchema,
    terms: z.record(z.string(), z.unknown()),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["buyer", "investor"].includes(actor.accountType)) {
      throw new Error("Participant account required");
    }
    const sql = await getSql();
    const enquiryRows = await sql<{
      id: string; opportunity_id: string; participant_id: string; participant_user_id: string;
      participant_class: string; publication_state: string; buyer_visibility: boolean; investor_visibility: boolean; max_version: number;
    }>`
      select e.id, e.opportunity_id, e.participant_id, e.participant_user_id,
             e.participant_class,o.publication_state,o.buyer_visibility,o.investor_visibility,
             coalesce((select max(f.version) from public.bridge_opportunity_offers f where f.enquiry_id=e.id),0)::int as max_version
      from public.bridge_opportunity_enquiries e
      join public.bridge_commercial_opportunities o on o.id=e.opportunity_id
      join public.bridge_opportunity_participants p on p.id = e.participant_id
      where e.id = ${data.enquiryId}
        and e.participant_user_id = ${actor.userId}
        and e.participant_class = ${actor.accountType === "buyer" ? "BUYER" : "INVESTOR"}
        and p.grant_status = 'ACTIVE'
        and (p.expires_at is null or p.expires_at > now())
        and o.publication_state not in ('CLOSED','WITHDRAWN')
        and ((e.participant_class='BUYER' and o.buyer_visibility) or (e.participant_class='INVESTOR' and o.investor_visibility))
      limit 1`;
    const enquiry = enquiryRows[0];
    if (!enquiry) throw new Error("Not found");
    const version = Number(enquiry.max_version) + 1;
    const created = await sql<{ id: string }>`
      insert into public.bridge_opportunity_offers
        (opportunity_id, enquiry_id, participant_id, proposer_user_id, version, terms)
      values (${enquiry.opportunity_id}, ${enquiry.id}, ${enquiry.participant_id},
              ${actor.userId}, ${version}, ${JSON.stringify(data.terms)}::jsonb)
      returning id`;
    const offerId = created[0]?.id;
    if (!offerId) throw new Error("Offer creation failed");
    await sql`
      insert into public.bridge_opportunity_negotiation_events
        (opportunity_id, enquiry_id, offer_id, actor_user_id, event_type, event_payload)
      values (${enquiry.opportunity_id}, ${enquiry.id}, ${offerId}, ${actor.userId},
        ${version === 1 ? "OFFER_SUBMITTED" : "COUNTEROFFER_SUBMITTED"},
        ${JSON.stringify({ version })}::jsonb)`;
    await sql`
      insert into public.bridge_commercial_network_audit
        (opportunity_id, actor_user_id, action, entity_type, entity_id, metadata)
      values (${enquiry.opportunity_id}, ${actor.userId}, 'offer.submitted',
        'bridge_opportunity_offer', ${offerId}, ${JSON.stringify({ version })}::jsonb)`;
    return { offerId, version };
  });

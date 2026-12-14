import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const idSchema = z.string().uuid();

function requireCreator(accountType: string) {
  if (accountType !== "independent_creator" && accountType !== "studio") {
    throw new Error("A verified Creator or Studio account is required.");
  }
}
function requireBuyer(accountType: string) {
  if (accountType !== "buyer") throw new Error("A verified Buyer account is required.");
}
function requireMarketplaceAdmin(role: string | null) {
  if (role !== "admin" && role !== "super_admin") {
    throw new Error("Marketplace moderation requires Admin or Super Admin.");
  }
}

/** Creator can create a private draft offer for a title they already own. */
export const createCreatorFilmListing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(1).max(80),
    headline: z.string().trim().min(3).max(180),
    description: z.string().trim().max(5000).default(""),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCreator(actor.accountType);
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      select id from bridge_titles
      where id = ${data.titleId}
        and (
          (owner_user_id = ${actor.userId} and owner_account_type = ${actor.accountType})
          or (
            ${actor.accountType} = 'studio'
            and owner_account_type = 'studio'
            and owner_organization_id = ${actor.organizationId ?? null}
            and ${actor.organizationId ?? null} is not null
            and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id = bridge_titles.owner_organization_id
                and m.user_id = ${actor.userId}
                and m.status = 'active'
            )
          )
        )
      limit 1
    `;
    if (!owned[0]) throw new Error("You can only list a title owned by your verified Creator or Studio organization.");
    const existingListing = await sql<{ creator_user_id: string }>`
      select creator_user_id from bridge_creator_film_listings where title_id=${data.titleId} limit 1
    `;
    if (existingListing[0] && existingListing[0].creator_user_id !== actor.userId) {
      throw new Error("This title already has a Marketplace listing managed by another account. Contact the listing owner or Admin.");
    }
    const rows = await sql<{ id: string }>`
      insert into bridge_creator_film_listings
        (title_id, creator_user_id, headline, description, listing_status)
      values (${data.titleId}, ${actor.userId}, ${data.headline}, ${data.description}, 'DRAFT')
      on conflict (title_id, creator_user_id) do update
        set headline = excluded.headline,
            description = excluded.description,
            updated_at = now()
        where bridge_creator_film_listings.listing_status in ('DRAFT','CHANGES_REQUESTED')
      returning id::text
    `;
    if (!rows[0]) throw new Error("An existing submitted or moderated listing cannot be overwritten.");
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.film_listing.draft_saved",
      entityType: "bridge_creator_film_listing",
      entityId: rows[0].id,
      metadata: { titleId: data.titleId, listingStatus: "DRAFT" },
    });
    return { listingId: rows[0].id, status: "DRAFT" as const };
  });

/** Creator service offers are independent of the Crayons-operated service catalog. */
export const createCreatorServiceListing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    category: z.enum(["PRODUCTION", "POST_PRODUCTION", "DUBBING", "SUBTITLING", "DISTRIBUTION", "MARKETING", "OTHER"]),
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(20).max(5000),
    languages: z.array(z.string().trim().min(2).max(40)).max(30).default([]),
    territories: z.array(z.string().trim().min(2).max(80)).max(100).default([]),
    indicativePrice: z.number().min(0).max(9999999999).nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
    availabilityNote: z.string().max(500).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCreator(actor.accountType);
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      insert into bridge_creator_service_listings
        (creator_user_id, category, title, description, languages, territories,
         indicative_price, currency, availability_note)
      values (${actor.userId}, ${data.category}, ${data.title}, ${data.description},
        ${data.languages}, ${data.territories}, ${data.indicativePrice ?? null},
        ${data.currency}, ${data.availabilityNote ?? null})
      returning id::text
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.service_listing.draft_created",
      entityType: "bridge_creator_service_listing",
      entityId: rows[0].id,
      metadata: { category: data.category },
    });
    return { listingId: rows[0].id, status: "DRAFT" as const };
  });

/** Only already approved listings are returned to buyers. */
export const listApprovedMarketplaceListings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireBuyer(actor.accountType);
    const sql = await getSql();
    const [films, services] = await Promise.all([
      sql<any>`
        select l.id::text, l.headline, l.description, l.created_at,
               t.id as title_id, t.name as title_name, t.language, t.year,
               p.display_name as creator_name
        from bridge_creator_film_listings l
        join bridge_titles t on t.id = l.title_id
        join bridge_profiles p on p.user_id = l.creator_user_id
        where l.listing_status = 'APPROVED'
        order by l.updated_at desc limit 200
      `,
      sql<any>`
        select l.id::text, l.category, l.title, l.description, l.languages,
               l.territories, l.indicative_price, l.currency, l.availability_note,
               p.display_name as creator_name
        from bridge_creator_service_listings l
        join bridge_profiles p on p.user_id = l.creator_user_id
        where l.listing_status = 'APPROVED'
        order by l.updated_at desc limit 200
      `,
    ]);
    return { films, services };
  });

/** Buyer enquiries are scoped to one approved listing and do not grant title access. */
export const createMarketplaceEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    filmListingId: idSchema.optional(),
    serviceListingId: idSchema.optional(),
    subject: z.string().trim().min(3).max(180),
    message: z.string().trim().min(10).max(5000),
  }).refine((v) => Number(Boolean(v.filmListingId)) + Number(Boolean(v.serviceListingId)) === 1, {
    message: "Choose exactly one approved film or service listing.",
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireBuyer(actor.accountType);
    const sql = await getSql();
    const approved = data.filmListingId
      ? await sql<{ id: string }>`select id::text from bridge_creator_film_listings where id = ${data.filmListingId} and listing_status = 'APPROVED'`
      : await sql<{ id: string }>`select id::text from bridge_creator_service_listings where id = ${data.serviceListingId} and listing_status = 'APPROVED'`;
    if (!approved[0]) throw new Error("Only approved Marketplace listings can receive enquiries.");
    const rows = await sql<{ id: string }>`
      insert into bridge_marketplace_enquiries
        (buyer_user_id, film_listing_id, service_listing_id, subject, message)
      values (${actor.userId}, ${data.filmListingId ?? null}, ${data.serviceListingId ?? null},
        ${data.subject}, ${data.message})
      returning id::text
    `;
    await sql<any>`
      insert into bridge_marketplace_deal_events (enquiry_id, actor_user_id, event_type, note)
      values (${rows[0].id}::uuid, ${actor.userId}, 'ENQUIRY_SUBMITTED',
        'Buyer submitted a Marketplace enquiry. No title access or license was granted.')
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.enquiry.created",
      entityType: "bridge_marketplace_enquiry",
      entityId: rows[0].id,
      metadata: { filmListingId: data.filmListingId ?? null, serviceListingId: data.serviceListingId ?? null },
    });
    return { enquiryId: rows[0].id, status: "SUBMITTED" as const };
  });

/** Admin moderation is separate from title QC/Legal and cannot publish Loop content. */
export const moderateMarketplaceListing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    listingType: z.enum(["FILM", "SERVICE"]),
    listingId: idSchema,
    decision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REJECTED"]),
    note: z.string().trim().min(5).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireMarketplaceAdmin(actor.internalRole);
    const sql = await getSql();
    if (data.listingType === "FILM") {
      const rows = await sql<{ id: string; title_id: string; creator_user_id: string }>`
        select id::text, title_id, creator_user_id
        from bridge_creator_film_listings where id = ${data.listingId}::uuid
      `;
      if (!rows[0]) throw new Error("Film listing not found.");
      if (data.decision === "APPROVED") {
        const evidenceSchema = await sql<{ available: boolean }>`
          select to_regclass('public.bridge_legal_evidence_reviews') is not null as available
        `;
        if (!evidenceSchema[0]?.available) {
          throw new Error("Independent Legal evidence-review schema is unavailable; film listing approval remains BLOCKED.");
        }
        const gates = await sql<{ eligible: boolean }>`
          select (
            (
              t.owner_user_id = l.creator_user_id
              or (
                t.owner_account_type = 'studio'
                and t.owner_organization_id is not null
                and exists (
                  select 1 from bridge_organization_memberships m
                  where m.organization_id = t.owner_organization_id
                    and m.user_id = l.creator_user_id
                    and m.status = 'active'
                )
              )
            )
            and t.status = 'LICENSING_READY'
            and exists (
              select 1 from (
                select c.status,c.reviewed_by
                from bridge_legal_cases c
                where c.title_id=t.id
                order by c.created_at desc,c.reviewed_at desc nulls last
                limit 1
              ) latest_case
              join bridge_profiles lr on lr.user_id=latest_case.reviewed_by
              where latest_case.status='APPROVED'
                and lr.internal_role='legal_reviewer'
                and lr.organization_id is null
                and lr.user_id <> t.owner_user_id
                and not exists (
                  select 1 from bridge_organization_memberships lm
                  where lm.organization_id=t.owner_organization_id
                    and lm.user_id=lr.user_id and lm.status='active'
                )
            )
            and exists (
              select 1 from bridge_rights_grants g
              where g.id = (
                select g2.id from bridge_rights_grants g2
                where g2.title_id=t.id and g2.languages @> ARRAY[t.language]::text[]
                order by g2.created_at desc,g2.id desc limit 1
              )
              and g.status='VALID'
            )
            and exists (
              select 1 from bridge_title_document_links dl
              join bridge_creator_documents d on d.id=dl.document_id
                and d.status='VERIFIED' and d.revoked_at is null
              join bridge_legal_evidence_reviews er
                on er.title_id=dl.title_id and er.document_id=dl.document_id
              join bridge_profiles lr on lr.user_id=er.reviewer_user_id
              where dl.title_id=t.id
                and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
                and d.document_type='OWNERSHIP_CHAIN_OF_TITLE'
                and (
                  (t.owner_account_type='independent_creator' and d.owner_account_type='independent_creator' and d.owner_user_id=t.owner_user_id)
                  or (t.owner_account_type='studio' and d.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id::text)
                )
                and er.source_kind='creator_document'
                and er.decision='ACCEPTED_AS_EVIDENCE'
                and not exists (
                  select 1 from bridge_legal_evidence_reviews newer
                  where newer.title_id=er.title_id
                    and newer.document_id=er.document_id
                    and newer.source_kind=er.source_kind
                    and (newer.reviewed_at,newer.created_at) > (er.reviewed_at,er.created_at)
                )
                and lr.internal_role='legal_reviewer'
                and lr.organization_id is null
                and lr.user_id <> t.owner_user_id
                and not exists (
                  select 1 from bridge_organization_memberships lm
                  where lm.organization_id=t.owner_organization_id
                    and lm.user_id=lr.user_id and lm.status='active'
                )
            )
            and exists (
              select 1 from bridge_title_document_links dl
              join bridge_creator_documents d on d.id=dl.document_id
                and d.status='VERIFIED' and d.revoked_at is null
              join bridge_legal_evidence_reviews er
                on er.title_id=dl.title_id and er.document_id=dl.document_id
              join bridge_profiles lr on lr.user_id=er.reviewer_user_id
              where dl.title_id=t.id
                and upper(dl.evidence_type) in ('FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT')
                and d.document_type=any(ARRAY['FINISHED_FILM_AGREEMENT','DISTRIBUTION_AGREEMENT']::text[])
                and (
                  (t.owner_account_type='independent_creator' and d.owner_account_type='independent_creator' and d.owner_user_id=t.owner_user_id)
                  or (t.owner_account_type='studio' and d.owner_account_type='studio' and d.owner_organization_id=t.owner_organization_id::text)
                )
                and er.source_kind='creator_document'
                and er.decision='ACCEPTED_AS_EVIDENCE'
                and not exists (
                  select 1 from bridge_legal_evidence_reviews newer
                  where newer.title_id=er.title_id
                    and newer.document_id=er.document_id
                    and newer.source_kind=er.source_kind
                    and (newer.reviewed_at,newer.created_at) > (er.reviewed_at,er.created_at)
                )
                and lr.internal_role='legal_reviewer'
                and lr.organization_id is null
                and lr.user_id <> t.owner_user_id
                and not exists (
                  select 1 from bridge_organization_memberships lm
                  where lm.organization_id=t.owner_organization_id
                    and lm.user_id=lr.user_id and lm.status='active'
                )
            )
          ) as eligible
          from bridge_titles t
          join bridge_creator_film_listings l on l.title_id = t.id
          where l.id = ${data.listingId}::uuid
        `;
        if (!gates[0]?.eligible) throw new Error("Film listing cannot be approved: owner mapping, Licensing Ready, approved Legal case, valid language-matched grant, current verified documents, accepted chain-of-title evidence and accepted executed-agreement evidence are all required.");
      }
      const updatedRows = await sql<{ id: string }>`
        update bridge_creator_film_listings
        set listing_status = ${data.decision}, moderation_note = ${data.note},
            reviewed_by = ${actor.userId}, reviewed_at = now(), updated_at = now()
        where id = ${data.listingId}::uuid
          and listing_status in ('SUBMITTED','IN_REVIEW')
        returning id::text
      `;
      if (!updatedRows[0]) throw new Error("Film listing is not awaiting moderation.");
    } else {
      const rows = await sql<{ id: string }>`
        update bridge_creator_service_listings
        set listing_status = ${data.decision}, moderation_note = ${data.note},
            reviewed_by = ${actor.userId}, reviewed_at = now(), updated_at = now()
        where id = ${data.listingId}::uuid
          and listing_status in ('SUBMITTED','IN_REVIEW')
        returning id::text
      `;
      if (!rows[0]) throw new Error("Service listing is not awaiting moderation.");
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.listing.moderated",
      entityType: data.listingType === "FILM" ? "bridge_creator_film_listing" : "bridge_creator_service_listing",
      entityId: data.listingId,
      metadata: { decision: data.decision, note: data.note, loopPublicationAuthorized: false },
    });
    return { listingId: data.listingId, status: data.decision };
  });

/** Creator explicitly submits a draft listing for independent admin moderation. */
export const submitCreatorMarketplaceListing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ listingType: z.enum(["FILM", "SERVICE"]), listingId: idSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCreator(actor.accountType);
    const sql = await getSql();
    const table = data.listingType === "FILM" ? "film" : "service";
    const rows = table === "film"
      ? await sql<{ id: string }>`update bridge_creator_film_listings set listing_status='SUBMITTED', updated_at=now() where id=${data.listingId}::uuid and creator_user_id=${actor.userId} and listing_status in ('DRAFT','CHANGES_REQUESTED') returning id::text`
      : await sql<{ id: string }>`update bridge_creator_service_listings set listing_status='SUBMITTED', updated_at=now() where id=${data.listingId}::uuid and creator_user_id=${actor.userId} and listing_status in ('DRAFT','CHANGES_REQUESTED') returning id::text`;
    if (!rows[0]) throw new Error("Listing not found, not owned by this account, or not eligible for submission.");
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.listing.submitted",
      entityType: table === "film" ? "bridge_creator_film_listing" : "bridge_creator_service_listing",
      entityId: data.listingId,
      metadata: { listingStatus: "SUBMITTED" },
    });
    return { listingId: data.listingId, status: "SUBMITTED" as const };
  });

/** Only the listing owner can issue a commercial quotation against its enquiry. */
export const issueMarketplaceQuotation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    enquiryId: idSchema,
    amount: z.number().min(0).max(9999999999),
    currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
    terms: z.string().trim().min(10).max(5000),
    validUntil: z.string().datetime().optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCreator(actor.accountType);
    const sql = await getSql();
    const rows = await sql<{ enquiry_id: string }>`
      select e.id::text as enquiry_id
      from bridge_marketplace_enquiries e
      left join bridge_creator_film_listings f on f.id = e.film_listing_id
      left join bridge_creator_service_listings s on s.id = e.service_listing_id
      left join bridge_titles t on t.id = f.title_id
      where e.id = ${data.enquiryId}::uuid
        and e.enquiry_status in ('SUBMITTED','ACKNOWLEDGED','IN_DISCUSSION')
        and coalesce(f.listing_status,s.listing_status)='APPROVED'
        and (
          (f.creator_user_id = ${actor.userId} and (
            t.owner_user_id = ${actor.userId}
            or (t.owner_account_type='studio' and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id=t.owner_organization_id
                and m.user_id=${actor.userId} and m.status='active'
            ))
          ))
          or s.creator_user_id = ${actor.userId}
        )
      limit 1
    `;
    if (!rows[0]) throw new Error("Enquiry not found, listing is no longer approved, or this account does not own the listed offer.");
    await sql`update bridge_marketplace_quotations
      set quotation_status='SUPERSEDED'
      where enquiry_id=${data.enquiryId}::uuid and quotation_status='ISSUED'`;
    const quote = await sql<{ id: string }>`
      insert into bridge_marketplace_quotations
        (enquiry_id, issuer_user_id, amount, currency, terms, valid_until, quotation_status)
      values (${data.enquiryId}::uuid, ${actor.userId}, ${data.amount}, ${data.currency},
        ${data.terms}, ${data.validUntil ?? null}, 'ISSUED')
      returning id::text
    `;
    await sql<any>`
      update bridge_marketplace_enquiries set enquiry_status='QUOTE_ISSUED', updated_at=now()
      where id=${data.enquiryId}::uuid
    `;
    await sql<any>`
      insert into bridge_marketplace_deal_events (enquiry_id, actor_user_id, event_type, note, metadata)
      values (${data.enquiryId}::uuid, ${actor.userId}, 'QUOTATION_ISSUED',
        'A commercial quotation was issued; this is not an executed license or proof of payment.',
        ${JSON.stringify({ quotationId: quote[0].id, amount: data.amount, currency: data.currency })}::jsonb)
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.quotation.issued",
      entityType: "bridge_marketplace_quotation",
      entityId: quote[0].id,
      metadata: { enquiryId: data.enquiryId, currency: data.currency, amount: data.amount },
    });
    return { quotationId: quote[0].id, status: "ISSUED" as const };
  });


/**
 * Investor Desk: discovery and non-binding interest only; approved creator film offers only.
 * This intentionally accepts no amount, valuation, return, ownership percentage,
 * funding commitment, payment, or investment terms.
 */
export const listApprovedInvestorProjects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "investor") {
      throw new Error("A verified Investor account is required.");
    }
    const sql = await getSql();
    return await sql<any>`
      select l.id::text as listing_id, l.headline, l.description,
             t.id as title_id, t.name as title_name, t.language, t.year,
             p.display_name as creator_name, l.updated_at
      from bridge_creator_film_listings l
      join bridge_titles t on t.id = l.title_id
      join bridge_profiles p on p.user_id = l.creator_user_id
      where l.listing_status = 'APPROVED'
      order by l.updated_at desc
      limit 200
    `;
  });

/** Records a non-binding expression of interest; it is not an investment offer or commitment. */
export const submitInvestorProjectInterest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    filmListingId: idSchema,
    message: z.string().trim().min(10).max(3000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "investor") {
      throw new Error("A verified Investor account is required.");
    }
    const sql = await getSql();
    const listing = await sql<{ id: string }>`
      select id::text from bridge_creator_film_listings
      where id = ${data.filmListingId}::uuid and listing_status = 'APPROVED'
      limit 1
    `;
    if (!listing[0]) throw new Error("Only approved film projects can receive investor interest.");
    const rows = await sql<{ id: string }>`
      insert into bridge_investor_project_interests
        (investor_user_id, film_listing_id, message, interest_status)
      values (${actor.userId}, ${data.filmListingId}::uuid, ${data.message}, 'SUBMITTED')
      on conflict (investor_user_id, film_listing_id)
        where interest_status in ('SUBMITTED','UNDER_REVIEW','CONTACT_REQUESTED')
      do nothing
      returning id::text
    `;
    if (!rows[0]) throw new Error("An active expression of interest already exists for this project.");
    await writeAudit({
      actorUserId: actor.userId,
      action: "marketplace.investor_interest.submitted",
      entityType: "bridge_investor_project_interest",
      entityId: rows[0].id,
      metadata: {
        filmListingId: data.filmListingId,
        binding: false,
        investmentCommitment: false,
        ownershipGranted: false,
        paymentCreated: false,
        investmentMappingCreated: false,
      },
    });
    return { interestId: rows[0].id, status: "SUBMITTED" as const, binding: false as const };
  });


/** Creator inbox: only enquiries attached to listings owned by the signed-in creator. */
export const listCreatorMarketplaceWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCreator(actor.accountType);
    const sql = await getSql();
    const [films, services, enquiries, interests, metrics] = await Promise.all([
      sql<any>`select l.id::text, l.title_id, l.headline, l.description, l.listing_status,
                 l.moderation_note, l.created_at, l.updated_at, t.name as title_name
          from bridge_creator_film_listings l
          join bridge_titles t on t.id=l.title_id
          where l.creator_user_id=${actor.userId}
            and (
              t.owner_user_id=${actor.userId}
              or (t.owner_account_type='studio' and exists (
                select 1 from bridge_organization_memberships m
                where m.organization_id=t.owner_organization_id
                  and m.user_id=${actor.userId} and m.status='active'
              ))
            )
          order by l.updated_at desc limit 200`,
      sql<any>`select id::text, category, title, description, listing_status, moderation_note,
                 created_at, updated_at
          from bridge_creator_service_listings
          where creator_user_id=${actor.userId}
          order by updated_at desc limit 200`,
      sql<any>`select e.id::text, e.subject, e.message, e.enquiry_status, e.created_at,
                 e.buyer_user_id, p.display_name as buyer_name,
                 coalesce(f.headline, s.title) as listing_title,
                 q.id::text as quotation_id, q.amount, q.currency, q.terms,
                 q.quotation_status, q.valid_until,
                 (select coalesce(jsonb_agg(jsonb_build_object('eventType',d.event_type,'note',d.note,'createdAt',d.created_at) order by d.created_at),'[]'::jsonb)
                  from bridge_marketplace_deal_events d where d.enquiry_id=e.id) as events
          from bridge_marketplace_enquiries e
          left join bridge_creator_film_listings f on f.id=e.film_listing_id
          left join bridge_creator_service_listings s on s.id=e.service_listing_id
          join bridge_profiles p on p.user_id=e.buyer_user_id
          left join lateral (
            select * from bridge_marketplace_quotations
            where enquiry_id=e.id order by created_at desc limit 1
          ) q on true
          left join bridge_titles ft on ft.id=f.title_id
          where (
            f.creator_user_id=${actor.userId}
            and (
              ft.owner_user_id=${actor.userId}
              or (ft.owner_account_type='studio' and exists (
                select 1 from bridge_organization_memberships m
                where m.organization_id=ft.owner_organization_id
                  and m.user_id=${actor.userId} and m.status='active'
              ))
            )
          ) or s.creator_user_id=${actor.userId}
          order by e.created_at desc limit 200`,
      sql<any>`select i.id::text, i.message, i.interest_status, i.created_at,
                 p.display_name as investor_name, f.headline, t.name as title_name
          from bridge_investor_project_interests i
          join bridge_creator_film_listings f on f.id=i.film_listing_id
          join bridge_titles t on t.id=f.title_id
          join bridge_profiles p on p.user_id=i.investor_user_id
          where f.creator_user_id=${actor.userId}
            and (
              t.owner_user_id=${actor.userId}
              or (t.owner_account_type='studio' and exists (
                select 1 from bridge_organization_memberships m
                where m.organization_id=t.owner_organization_id
                  and m.user_id=${actor.userId} and m.status='active'
              ))
            )
          order by i.created_at desc limit 200`,
      sql<any>`select
        (select count(*)::int from bridge_marketplace_enquiries e
          left join bridge_creator_film_listings f on f.id=e.film_listing_id
          left join bridge_titles t on t.id=f.title_id
          left join bridge_creator_service_listings s on s.id=e.service_listing_id
          where (f.creator_user_id=${actor.userId} and (
            t.owner_user_id=${actor.userId}
            or (t.owner_account_type='studio' and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id=t.owner_organization_id and m.user_id=${actor.userId} and m.status='active'
            ))
          )) or s.creator_user_id=${actor.userId}) as enquiry_count,
        (select count(*)::int from bridge_marketplace_quotations q
          join bridge_marketplace_enquiries e on e.id=q.enquiry_id
          left join bridge_creator_film_listings f on f.id=e.film_listing_id
          left join bridge_titles t on t.id=f.title_id
          left join bridge_creator_service_listings s on s.id=e.service_listing_id
          where (f.creator_user_id=${actor.userId} and (
            t.owner_user_id=${actor.userId}
            or (t.owner_account_type='studio' and exists (
              select 1 from bridge_organization_memberships m
              where m.organization_id=t.owner_organization_id and m.user_id=${actor.userId} and m.status='active'
            ))
          )) or s.creator_user_id=${actor.userId}) as quotation_count,
        (select count(*)::int from bridge_marketplace_quotations q
          join bridge_marketplace_enquiries e on e.id=q.enquiry_id
          left join bridge_creator_film_listings f on f.id=e.film_listing_id
          left join bridge_titles t on t.id=f.title_id
          left join bridge_creator_service_listings s on s.id=e.service_listing_id
          where q.quotation_status='ACCEPTED'
            and ((f.creator_user_id=${actor.userId} and (
              t.owner_user_id=${actor.userId}
              or (t.owner_account_type='studio' and exists (
                select 1 from bridge_organization_memberships m
                where m.organization_id=t.owner_organization_id and m.user_id=${actor.userId} and m.status='active'
              ))
            )) or s.creator_user_id=${actor.userId})) as accepted_quotes,
        (select coalesce(sum(q.amount),0)::numeric(14,2) from bridge_marketplace_quotations q
          join bridge_marketplace_enquiries e on e.id=q.enquiry_id
          left join bridge_creator_film_listings f on f.id=e.film_listing_id
          left join bridge_titles t on t.id=f.title_id
          left join bridge_creator_service_listings s on s.id=e.service_listing_id
          where q.quotation_status <> 'SUPERSEDED'
            and ((f.creator_user_id=${actor.userId} and (
              t.owner_user_id=${actor.userId}
              or (t.owner_account_type='studio' and exists (
                select 1 from bridge_organization_memberships m
                where m.organization_id=t.owner_organization_id and m.user_id=${actor.userId} and m.status='active'
              ))
            )) or s.creator_user_id=${actor.userId})) as quoted_value_inr`,
    ]);
    return { films, services, enquiries, interests, metrics: metrics[0] ?? { enquiry_count:0, quotation_count:0, accepted_quotes:0, quoted_value_inr:0 } };
  });

/** Buyer can see only its own enquiries and quotations. */
export const listBuyerMarketplaceEnquiries = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireBuyer(actor.accountType);
    const sql = await getSql();
    return await sql<any>`select e.id::text, e.subject, e.message, e.enquiry_status, e.created_at,
        coalesce(f.headline, s.title) as listing_title,
        q.id::text as quotation_id, q.amount, q.currency, q.terms,
        q.quotation_status, q.valid_until,
        (select coalesce(jsonb_agg(jsonb_build_object('eventType',d.event_type,'note',d.note,'createdAt',d.created_at) order by d.created_at),'[]'::jsonb)
         from bridge_marketplace_deal_events d where d.enquiry_id=e.id) as events
      from bridge_marketplace_enquiries e
      left join bridge_creator_film_listings f on f.id=e.film_listing_id
      left join bridge_creator_service_listings s on s.id=e.service_listing_id
      left join lateral (
        select * from bridge_marketplace_quotations
        where enquiry_id=e.id order by created_at desc limit 1
      ) q on true
      where e.buyer_user_id=${actor.userId}
      order by e.created_at desc limit 200`;
  });

/** A buyer's quotation response is negotiation only, never license acceptance or payment. */
export const respondToMarketplaceQuotation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ enquiryId: idSchema, quotationId: idSchema, decision: z.enum(["ACCEPTED","DECLINED"]) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireBuyer(actor.accountType);
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update bridge_marketplace_quotations q
      set quotation_status=${data.decision}
      from bridge_marketplace_enquiries e
      where q.id=${data.quotationId}::uuid
        and q.enquiry_id=e.id and e.id=${data.enquiryId}::uuid
        and e.buyer_user_id=${actor.userId}
        and q.quotation_status='ISSUED'
        and (q.valid_until is null or q.valid_until > now())
      returning q.id::text
    `;
    if (!rows[0]) throw new Error("Quotation not found, expired, or already responded to.");
    await sql<any>`update bridge_marketplace_enquiries set enquiry_status=${data.decision}, updated_at=now()
      where id=${data.enquiryId}::uuid and buyer_user_id=${actor.userId}`;
    await sql<any>`insert into bridge_marketplace_deal_events(enquiry_id,actor_user_id,event_type,note,metadata)
      values(${data.enquiryId}::uuid,${actor.userId},${"QUOTATION_"+data.decision},
        'Buyer quotation response is negotiation only; no license, buyer title access, or payment was created.',
        ${JSON.stringify({quotationId:data.quotationId, binding:false, licenseCreated:false, paymentCreated:false})}::jsonb)`;
    await writeAudit({actorUserId:actor.userId,action:"marketplace.quotation.responded",
      entityType:"bridge_marketplace_quotation",entityId:data.quotationId,
      metadata:{enquiryId:data.enquiryId,decision:data.decision,licenseCreated:false,paymentCreated:false}});
    return {quotationId:data.quotationId,status:data.decision,binding:false as const};
  });

/** Admin review queue. It never includes private draft listings. */
export const listMarketplaceModerationQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireMarketplaceAdmin(actor.internalRole);
    const sql = await getSql();
    const [films, services, interests] = await Promise.all([
      sql<any>`select l.id::text,l.headline,l.description,l.listing_status,l.created_at,
                 t.id as title_id,t.name as title_name,t.status as title_status,
                 t.owner_user_id,l.creator_user_id,p.display_name as creator_name
          from bridge_creator_film_listings l
          join bridge_titles t on t.id=l.title_id
          join bridge_profiles p on p.user_id=l.creator_user_id
          where l.listing_status in ('SUBMITTED','IN_REVIEW')
          order by l.created_at asc limit 200`,
      sql<any>`select l.id::text,l.category,l.title,l.description,l.listing_status,l.created_at,
                 p.display_name as creator_name
          from bridge_creator_service_listings l
          join bridge_profiles p on p.user_id=l.creator_user_id
          where l.listing_status in ('SUBMITTED','IN_REVIEW')
          order by l.created_at asc limit 200`,
      sql<any>`select i.id::text,i.message,i.interest_status,i.created_at,
                 p.display_name as investor_name,f.headline,t.name as title_name
          from bridge_investor_project_interests i
          join bridge_creator_film_listings f on f.id=i.film_listing_id
          join bridge_titles t on t.id=f.title_id
          join bridge_profiles p on p.user_id=i.investor_user_id
          where i.interest_status in ('SUBMITTED','UNDER_REVIEW','CONTACT_REQUESTED')
          order by i.created_at asc limit 200`,
    ]);
    return {films,services,interests};
  });

/** Creator or authorized admin can move an investor interest through review states. */
export const updateInvestorProjectInterest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    interestId:idSchema,
    decision:z.enum(["UNDER_REVIEW","CONTACT_REQUESTED","DECLINED","WITHDRAWN"]),
    note:z.string().trim().min(5).max(1000),
  }))
  .handler(async ({context,data}) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const sql=await getSql();
    const isAdmin=actor.internalRole==="admin" || actor.internalRole==="super_admin";
    const rows=await sql<{id:string}>`
      update bridge_investor_project_interests i
      set interest_status=${data.decision},
          reviewed_by=${isAdmin?actor.userId:null},
          reviewed_at=case when ${isAdmin} then now() else reviewed_at end,
          updated_at=now()
      where i.id=${data.interestId}::uuid
        and i.interest_status in ('SUBMITTED','UNDER_REVIEW','CONTACT_REQUESTED')
        and (
          (${isAdmin})
          or exists (
            select 1 from bridge_creator_film_listings f
            join bridge_titles t on t.id=f.title_id
            where f.id=i.film_listing_id and f.creator_user_id=${actor.userId}
              and ${actor.accountType} in ('independent_creator','studio')
              and (
                t.owner_user_id=${actor.userId}
                or (t.owner_account_type='studio' and exists (
                  select 1 from bridge_organization_memberships m
                  where m.organization_id=t.owner_organization_id
                    and m.user_id=${actor.userId} and m.status='active'
                ))
              )
          )
          or (i.investor_user_id=${actor.userId} and ${data.decision}='WITHDRAWN'
              and ${actor.accountType}='investor')
        )
      returning i.id::text
    `;
    if(!rows[0]) throw new Error("Interest not found or this account cannot update it.");
    await writeAudit({actorUserId:actor.userId,action:"marketplace.investor_interest.status_updated",
      entityType:"bridge_investor_project_interest",entityId:data.interestId,
      metadata:{decision:data.decision,note:data.note,binding:false,investmentCreated:false,ownershipGranted:false}});
    return {interestId:data.interestId,status:data.decision,binding:false as const};
  });


/** Investor can review only their own non-binding expressions of interest. */
export const listMyInvestorProjectInterests = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({context}) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.accountType!=="investor") throw new Error("A verified Investor account is required.");
    const sql=await getSql();
    return await sql<any>`select i.id::text,i.message,i.interest_status,i.created_at,
      f.headline,t.name as title_name
      from bridge_investor_project_interests i
      join bridge_creator_film_listings f on f.id=i.film_listing_id
      join bridge_titles t on t.id=f.title_id
      where i.investor_user_id=${actor.userId}
      order by i.created_at desc limit 200`;
  });

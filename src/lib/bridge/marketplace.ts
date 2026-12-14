import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const idSchema = z.string().uuid();
const listingStatusSchema = z.enum(["SUBMITTED", "WITHDRAWN"]);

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
        and owner_user_id = ${actor.userId}
        and owner_account_type = ${actor.accountType}
      limit 1
    `;
    if (!owned[0]) throw new Error("You can only list a title owned by your verified Creator account.");
    const rows = await sql<{ id: string }>`
      insert into bridge_creator_film_listings
        (title_id, creator_user_id, headline, description, listing_status)
      values (${data.titleId}, ${actor.userId}, ${data.headline}, ${data.description}, 'DRAFT')
      on conflict (title_id, creator_user_id) do update
        set headline = excluded.headline,
            description = excluded.description,
            updated_at = now()
      returning id::text
    `;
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
      sql`
        select l.id::text, l.headline, l.description, l.created_at,
               t.id as title_id, t.name as title_name, t.language, t.year,
               p.display_name as creator_name
        from bridge_creator_film_listings l
        join bridge_titles t on t.id = l.title_id
        join bridge_profiles p on p.user_id = l.creator_user_id
        where l.listing_status = 'APPROVED'
        order by l.updated_at desc limit 200
      `,
      sql`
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
    await sql`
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
        const gates = await sql<{ eligible: boolean }>`
          select (
            t.owner_user_id = l.creator_user_id
            and t.status = 'LICENSING_READY'
            and exists (select 1 from bridge_legal_cases c where c.title_id = t.id and c.status = 'APPROVED')
            and exists (select 1 from bridge_rights_grants g where g.title_id = t.id and g.status = 'VALID')
          ) as eligible
          from bridge_titles t
          join bridge_creator_film_listings l on l.title_id = t.id
          where l.id = ${data.listingId}::uuid
        `;
        if (!gates[0]?.eligible) throw new Error("Film listing cannot be approved: title ownership mapping, Licensing Ready status, approved Legal case and valid rights grant must all be verified first.");
      }
      await sql`
        update bridge_creator_film_listings
        set listing_status = ${data.decision}, moderation_note = ${data.note},
            reviewed_by = ${actor.userId}, reviewed_at = now(), updated_at = now()
        where id = ${data.listingId}::uuid
      `;
    } else {
      const exists = await sql<{ id: string }>`select id::text from bridge_creator_service_listings where id = ${data.listingId}::uuid`;
      if (!exists[0]) throw new Error("Service listing not found.");
      await sql`
        update bridge_creator_service_listings
        set listing_status = ${data.decision}, moderation_note = ${data.note},
            reviewed_by = ${actor.userId}, reviewed_at = now(), updated_at = now()
        where id = ${data.listingId}::uuid
      `;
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

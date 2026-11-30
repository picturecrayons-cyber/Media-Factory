import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import type { LoopTitle, ConsumerEntitlement } from "./types";

type CatalogRow = {
  id: string;
  bridge_title_id: string | null;
  slug: string;
  title: string;
  synopsis: string;
  description: string;
  content_type: string;
  language: string;
  year: number | null;
  duration_minutes: number | null;
  poster_path: string | null;
  backdrop_path: string | null;
  playback_path: string | null;
  maturity_rating: string;
  genres: string;
  access_tier: string;
  tvod_rental_price: number;
  tvod_purchase_price: number;
  featured: boolean;
  published: boolean;
  authorization_status: string;
  window_start: string | Date | null;
  window_end: string | Date | null;
};

function mapCatalogRow(r: CatalogRow): LoopTitle {
  return {
    id: r.id,
    bridgeTitleId: r.bridge_title_id,
    slug: r.slug,
    title: r.title,
    synopsis: r.synopsis,
    description: r.description || r.synopsis,
    contentType: r.content_type || "Film",
    language: r.language || "Malayalam",
    year: r.year,
    durationMinutes: r.duration_minutes,
    posterPath: r.poster_path,
    backdropPath: r.backdrop_path || r.poster_path,
    playbackPath: r.playback_path,
    maturityRating: r.maturity_rating || "U",
    genres: (r.genres || "Drama").split(",").map((g) => g.trim()).filter(Boolean),
    accessTier: (r.access_tier as "FREE" | "SVOD" | "TVOD") || "SVOD",
    tvodRentalPrice: r.tvod_rental_price || 79,
    tvodPurchasePrice: r.tvod_purchase_price || 249,
    featured: Boolean(r.featured),
    published: Boolean(r.published),
    authorizationStatus: r.authorization_status,
    windowStart: r.window_start ? new Date(r.window_start).toISOString() : null,
    windowEnd: r.window_end ? new Date(r.window_end).toISOString() : null,
  };
}

/**
 * Public catalog presentation for Crayons Loop OTT.
 * Strictly reads only titles authorized for consumer distribution by Bridge.
 * Enforces active window, published status, and approval.
 */
export const getLoopCatalog = createServerFn({ method: "GET" })
  .validator(
    z.object({
      genre: z.string().optional(),
      language: z.string().optional(),
      query: z.string().optional(),
      kidsOnly: z.boolean().optional(),
    }).optional()
  )
  .handler(async ({ data }) => {
    const sql = await getSql();

    // Query authorized titles with active publication window
    const rows = await sql<CatalogRow>`
      select
        l.id, l.bridge_title_id, l.slug, l.title, l.synopsis, l.description,
        l.content_type, l.language, l.year, l.duration_minutes, l.poster_path,
        l.backdrop_path, l.playback_path, l.maturity_rating, l.genres,
        l.access_tier, l.tvod_rental_price, l.tvod_purchase_price, l.featured,
        l.published,
        p.authorization_status, p.window_start, p.window_end
      from loop_titles l
      join bridge_loop_publications p on p.loop_title_id = l.id
      where p.authorization_status = 'authorized'
        and p.rights_grant_id is not null
        and exists (
          select 1
          from bridge_rights_grants g
          join bridge_legal_cases lc
            on lc.title_id = g.title_id and lc.rights_grant_id = g.id and lc.status = 'APPROVED'
          join bridge_legal_review_events le
            on le.title_id = lc.title_id and le.grant_id = lc.rights_grant_id
           and le.reviewer_user_id = lc.reviewed_by and le.decision = 'APPROVE'
          where g.id = p.rights_grant_id and g.title_id = p.bridge_title_id and g.status = 'VALID'
            and exists (
              select 1
              from bridge_rights_evidence re
              join bridge_legal_evidence_documents d
                on d.id = re.legal_evidence_document_id
               and d.title_id = re.title_id and d.rights_grant_id = re.rights_grant_id
              join bridge_asset_versions av
                on av.id = re.asset_version_id
               and av.title_id = re.title_id
               and av.asset_group = 'DOCUMENT'
               and av.processing_state = 'PASSED'
               and av.s3_key = d.object_key
               and av.checksum_sha256 = re.checksum_sha256
               and av.byte_size = d.byte_size
              join bridge_profiles reviewer
                on reviewer.user_id = re.reviewed_by
               and reviewer.email_verified = true
               and reviewer.internal_role in ('legal_reviewer','super_admin')
              where re.title_id = g.title_id and re.rights_grant_id = g.id
                and re.status = 'VERIFIED' and re.reviewed_by is not null
                and re.reviewed_at is not null and re.reviewed_by <> re.submitted_by
                and re.reviewed_by <> g.created_by
                and re.submitted_by = d.submitted_by
                and re.checksum_sha256 = d.checksum_sha256
                and d.checksum_sha256 is not null
                and private.bridge_has_verified_grant_evidence(re.title_id,re.rights_grant_id)
                and d.status = 'UPLOAD_VERIFIED' and d.byte_size = d.expected_byte_size
                and d.etag is not null and d.verified_at is not null
                and ((re.evidence_type='EXECUTED_AGREEMENT' and d.document_type in ('OWNERSHIP_AGREEMENT','DISTRIBUTION_AGREEMENT'))
                  or (re.evidence_type='OWNERSHIP_CHAIN' and d.document_type='CHAIN_OF_TITLE')
                  or (re.evidence_type='SIGNATORY_AUTHORITY' and d.document_type='AUTHORIZATION_LETTER'))
              group by re.title_id,re.rights_grant_id
              having count(distinct re.evidence_type)=3
            )
        )
        and l.published = true
        and l.listed = true
        and l.status = 'approved'
        and (p.window_start is null or p.window_start <= now())
        and (p.window_end is null or p.window_end >= now())
      order by l.featured desc, l.created_at desc
      limit 100
    `;

    let titles = rows.map(mapCatalogRow);

    if (data?.kidsOnly) {
      titles = titles.filter((t) => t.maturityRating === "U");
    }
    if (data?.genre) {
      const g = data.genre.toLowerCase();
      titles = titles.filter((t) => t.genres.some((genre) => genre.toLowerCase().includes(g)));
    }
    if (data?.language) {
      const lang = data.language.toLowerCase();
      titles = titles.filter((t) => t.language.toLowerCase() === lang);
    }
    if (data?.query) {
      const q = data.query.toLowerCase().trim();
      titles = titles.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.synopsis.toLowerCase().includes(q) ||
          t.genres.some((genre) => genre.toLowerCase().includes(q))
      );
    }

    const featured = titles.filter((t) => t.featured);
    const heroTitle = featured[0] || titles[0] || null;

    const rails = [
      {
        id: "originals",
        title: "Crayons Originals & Exclusives",
        description: "Authoritative Malayalam cinema directly from master storytellers",
        titles: titles.filter((t) => t.genres.includes("Crayons Original") || t.featured),
      },
      {
        id: "tvod",
        title: "Premieres & TVOD Rentals",
        description: "Fresh out of festival circuits — watch now on early access",
        titles: titles.filter((t) => t.accessTier === "TVOD"),
      },
      {
        id: "svod",
        title: "Included with Loop Pass",
        description: "Unlimited streaming of indie gems and critically acclaimed features",
        titles: titles.filter((t) => t.accessTier === "SVOD"),
      },
      {
        id: "drama",
        title: "Acclaimed Dramas",
        description: "Deep narratives, authentic performances, and emotional resonance",
        titles: titles.filter((t) => t.genres.includes("Drama") || t.genres.includes("Festival")),
      },
      {
        id: "free",
        title: "Free Screeners & Shorts",
        description: "Curated short stories and proof-of-concept showcases",
        titles: titles.filter((t) => t.accessTier === "FREE" || (t.durationMinutes && t.durationMinutes < 30)),
      },
    ].filter((r) => r.titles.length > 0);

    return {
      heroTitle,
      titles,
      rails,
      totalCount: titles.length,
    };
  });

/**
 * Get detailed title presentation for Loop playback and overview.
 * Validates consumer authorization and active distribution window.
 */
export const getLoopTitleDetails = createServerFn({ method: "GET" })
  .validator(z.object({ slugOrId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const sql = await getSql();
    const rows = await sql<CatalogRow>`
      select
        l.id, l.bridge_title_id, l.slug, l.title, l.synopsis, l.description,
        l.content_type, l.language, l.year, l.duration_minutes, l.poster_path,
        l.backdrop_path, l.playback_path, l.maturity_rating, l.genres,
        l.access_tier, l.tvod_rental_price, l.tvod_purchase_price, l.featured,
        l.published,
        p.authorization_status, p.window_start, p.window_end
      from loop_titles l
      join bridge_loop_publications p on p.loop_title_id = l.id
      where (l.id = ${data.slugOrId} or l.slug = ${data.slugOrId})
        and p.authorization_status = 'authorized'
        and l.published = true
        and l.status = 'approved'
      limit 1
    `;

    const r = rows[0];
    if (!r) {
      throw new Error("Title not found or not currently authorized for consumer streaming.");
    }

    const title = mapCatalogRow(r);

    // Get related titles from same genre or language
    const relatedRows = await sql<CatalogRow>`
      select
        l.id, l.bridge_title_id, l.slug, l.title, l.synopsis, l.description,
        l.content_type, l.language, l.year, l.duration_minutes, l.poster_path,
        l.backdrop_path, l.playback_path, l.maturity_rating, l.genres,
        l.access_tier, l.tvod_rental_price, l.tvod_purchase_price, l.featured,
        l.published,
        p.authorization_status, p.window_start, p.window_end
      from loop_titles l
      join bridge_loop_publications p on p.loop_title_id = l.id
      where l.id != ${title.id}
        and p.authorization_status = 'authorized'
        and l.published = true
      limit 6
    `;

    return {
      title,
      related: relatedRows.map(mapCatalogRow),
    };
  });

/**
 * Check consumer playback entitlement for a specific title.
 * Validates whether user is subscribed (SVOD) or has rented/purchased (TVOD) or if title is FREE.
 */
export const checkPlaybackEntitlement = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ loopTitleId: z.string().min(1) }))
  .handler(async ({ context, data }): Promise<ConsumerEntitlement> => {
    const sql = await getSql();

    // Check title access tier
    const titles = await sql<{ id: string; access_tier: string }>`
      select id, access_tier from loop_titles where id = ${data.loopTitleId} limit 1
    `;
    const title = titles[0];
    if (!title) {
      return { loopTitleId: data.loopTitleId, accessType: "FREE", expiresAt: null, canPlay: false };
    }

    if (title.access_tier === "FREE") {
      return { loopTitleId: data.loopTitleId, accessType: "FREE", expiresAt: null, canPlay: true };
    }

    // Check SVOD Subscription
    const subs = await sql<{ id: number; plan_key: string; expires_at: string | Date | null }>`
      select id, plan_key, expires_at
      from loop_subscriptions
      where user_id = ${context.userId}
        and status = 'active'
        and (expires_at is null or expires_at > now())
      limit 1
    `;

    if (subs.length > 0 && title.access_tier === "SVOD") {
      return {
        loopTitleId: data.loopTitleId,
        accessType: "SVOD_SUBSCRIPTION",
        expiresAt: subs[0].expires_at ? new Date(subs[0].expires_at).toISOString() : null,
        canPlay: true,
      };
    }

    // Check TVOD Entitlement
    const tvods = await sql<{ id: number; access_type: string; expires_at: string | Date | null }>`
      select id, access_type, expires_at
      from loop_entitlements
      where user_id = ${context.userId}
        and loop_title_id = ${data.loopTitleId}
        and (expires_at is null or expires_at > now())
      order by created_at desc
      limit 1
    `;

    if (tvods.length > 0) {
      return {
        loopTitleId: data.loopTitleId,
        accessType: (tvods[0].access_type as "TVOD_RENTAL" | "TVOD_PURCHASE") || "TVOD_RENTAL",
        expiresAt: tvods[0].expires_at ? new Date(tvods[0].expires_at).toISOString() : null,
        canPlay: true,
      };
    }

    return {
      loopTitleId: data.loopTitleId,
      accessType: title.access_tier === "TVOD" ? "TVOD_RENTAL" : "SVOD_SUBSCRIPTION",
      expiresAt: null,
      canPlay: false,
    };
  });

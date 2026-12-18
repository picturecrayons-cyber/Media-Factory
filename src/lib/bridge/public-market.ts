import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";

export type PublicMarketListing = {
  id: string;
  slug: string;
  title: string;
  synopsis: string | null;
  contentType: string;
  language: string | null;
  year: number | null;
  durationMinutes: number | null;
  featured: boolean;
  accessTier: string;
  posterAvailable: boolean;
};

/**
 * Public discovery is sourced only from Bridge's strict publication projection.
 * The database function excludes titles without current rights, owner-accepted
 * agreements, QC, legal evidence, authorized delivery and active publication.
 */
export const listPublicMarketListings = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    slug: string;
    title: string;
    synopsis: string | null;
    content_type: string;
    language: string | null;
    year: number | null;
    duration_minutes: number | null;
    featured: boolean;
    access_tier: string;
    poster_available: boolean;
  }>`
    select id, slug, title, synopsis, content_type, language, year,
           duration_minutes, featured, access_tier, poster_available
    from public.public_loop_catalog()
    order by featured desc, title asc
    limit 40
  `;
  return {
    listings: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      synopsis: row.synopsis,
      contentType: row.content_type,
      language: row.language,
      year: row.year,
      durationMinutes: row.duration_minutes,
      featured: row.featured,
      accessTier: row.access_tier,
      posterAvailable: row.poster_available,
    } satisfies PublicMarketListing)),
  };
});

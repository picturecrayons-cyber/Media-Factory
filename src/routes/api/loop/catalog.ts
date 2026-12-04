import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";

type PublicLoopCatalogRow = {
  id: string;
  bridge_title_id: string | null;
  slug: string | null;
  title: string | null;
  synopsis: string | null;
  description: string | null;
  content_type: string | null;
  language: string | null;
  year: number | null;
  duration_minutes: number | null;
  maturity_rating: string | null;
  director: string | null;
  is_original: boolean | null;
  original_badge: string | null;
  status: string | null;
  listed: boolean | null;
  published: boolean | null;
  featured: boolean | null;
  access_tier: string | null;
  tvod_rental_price: number | string | null;
  poster_available: boolean | null;
  backdrop_available: boolean | null;
  trailer_available: boolean | null;
};

/**
 * Read-only server-to-server projection of Bridge's canonical publication RPC.
 *
 * Vercel Preview deployment protection remains enabled. Loop calls this route
 * with the Bridge project's Vercel automation-bypass header; the secret is
 * stored only in Loop's branch-scoped server environment.
 */
export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      GET: async () => {
        const headers = {
          "Cache-Control": "private, no-store, max-age=0",
          "X-Robots-Tag": "noindex, nofollow",
        };

        try {
          const sql = await getSql();
          const rows = await sql<PublicLoopCatalogRow>`select * from public.public_loop_catalog()`;

          const titles = rows
            .filter((row) =>
              typeof row.id === "string" &&
              typeof row.slug === "string" &&
              typeof row.title === "string" &&
              row.bridge_title_id !== null
            )
            .map((row) => ({
              id: row.id,
              bridge_title_id: row.bridge_title_id,
              slug: row.slug,
              title: row.title,
              synopsis: row.synopsis,
              description: row.description,
              content_type: row.content_type,
              language: row.language,
              year: row.year,
              duration_minutes: row.duration_minutes,
              maturity_rating: row.maturity_rating,
              director: row.director,
              is_original: row.is_original === true,
              original_badge: row.original_badge,
              status: row.status,
              listed: row.listed === true,
              published: row.published === true,
              featured: row.featured === true,
              access_tier: row.access_tier,
              tvod_rental_price: row.tvod_rental_price,
              poster_available: row.poster_available === true,
              backdrop_available: row.backdrop_available === true,
              trailer_available: row.trailer_available === true,
              playback_available: false,
            }));

          return Response.json(
            { success: true, source: "crayons-bridge", count: titles.length, titles },
            { status: 200, headers },
          );
        } catch {
          // Do not expose SQL errors, database metadata, or credentials.
          return Response.json(
            { success: false, code: "BRIDGE_PUBLIC_CATALOG_UNAVAILABLE" },
            { status: 503, headers },
          );
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { verifyLoopMediaSignature } from "@/lib/bridge/loop-media-auth";

type PublicCatalogRow = {
  id: string;
  bridge_title_id: string;
  slug: string;
  title: string;
  synopsis: string | null;
  description: string | null;
  content_type: string;
  language: string;
  year: number | null;
  duration_minutes: number | null;
  maturity_rating: string | null;
  director: string | null;
  is_original: boolean;
  original_badge: string | null;
  status: string;
  listed: boolean;
  published: boolean;
  featured: boolean;
  access_tier: string;
  tvod_rental_price: number | string | null;
  included_with_plan: boolean;
  poster_available: boolean;
  backdrop_available: boolean;
  trailer_available: boolean;
};

const CATALOG_REQUEST = JSON.stringify({ operation: "public_catalog" });

export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.BRIDGE_MEDIA_SHARED_SECRET?.trim();
        if (!secret) {
          return Response.json(
            { success: false, code: "CATALOG_INTEGRATION_NOT_CONFIGURED" },
            { status: 503, headers: { "cache-control": "no-store" } },
          );
        }

        const timestamp = request.headers.get("x-bridge-timestamp") ?? "";
        const signature = request.headers.get("x-bridge-signature") ?? "";
        const rawBody = await request.text();

        if (
          rawBody.length > 256 ||
          rawBody !== CATALOG_REQUEST ||
          !verifyLoopMediaSignature(rawBody, timestamp, signature, secret)
        ) {
          return Response.json(
            { success: false, code: "UNAUTHORIZED_CATALOG_REQUEST" },
            { status: 401, headers: { "cache-control": "no-store" } },
          );
        }

        try {
          const sql = await getSql();
          // This existing Bridge-owned function is the sole publication authority.
          // Join only its already-authorized rows back to Bridge's title record to
          // expose one safe boolean. Never return the full metadata/commercial JSON.
          const titles = await sql<PublicCatalogRow>`
            select catalog.*,
                   coalesce(lower(loop_title.metadata->>'included_with_plan') = 'true', false) as included_with_plan
            from public.public_loop_catalog() as catalog
            join public.loop_titles as loop_title on loop_title.id = catalog.id
          `;

          return Response.json(
            {
              success: true,
              source: "bridge_authorized_catalog",
              count: titles.length,
              titles,
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch {
          return Response.json(
            { success: false, code: "BRIDGE_CATALOG_UNAVAILABLE" },
            { status: 503, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});

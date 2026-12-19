import { createFileRoute } from "@tanstack/react-router";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";

// Public marketing poster for the featured / Coming Soon slate only.
// Allowlisted slugs, poster-kind assets only — master, trailer, documents
// and every other title are never served here. The poster is the owner's
// verified artwork already shown in the title workspace; serving it does
// not imply rights/legal clearance (homepage/Loop badges stay honest).
const FEATURED_SLUGS = new Set([
  "jananam-1947-pranayam-thudarunnu",
  "pranayam-1947",
  "malayalakkara-residency",
]);

const MAX_POSTER_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

export const Route = createFileRoute("/api/public/featured-poster")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const slug = (
            new URL(request.url).searchParams.get("slug") ?? ""
          )
            .toLowerCase()
            .trim();
          if (!FEATURED_SLUGS.has(slug)) {
            return new Response(null, { status: 404 });
          }

          const sql = await getSql();
          const rows = await sql<{
            s3_key: string;
            content_type: string;
            byte_size: number | string;
          }>`
            select a.s3_key, a.content_type, a.byte_size
            from bridge_titles t
            join bridge_assets a
              on a.title_id = t.id
             and a.kind in ('poster', 'poster_vertical')
             and a.byte_size > 0
             and a.byte_size <= ${MAX_POSTER_BYTES}
             and a.content_type is not null
             and (
               not (to_jsonb(a) ? 'storage_business_state')
               or to_jsonb(a)->>'storage_business_state' = 'ACTIVE'
             )
             and (
               not (to_jsonb(a) ? 'restore_state')
               or to_jsonb(a)->>'restore_state' = 'READY'
             )
            where lower(t.slug) = ${slug}
              and to_jsonb(t)->>'merged_into_title_id' is null
            order by
              (a.s3_key = t.poster_key) desc,
              (a.kind = 'poster_vertical') desc,
              a.created_at desc
            limit 1
          `;

          const asset = rows[0];
          if (
            !asset ||
            !ALLOWED_IMAGE_TYPES.has(asset.content_type.toLowerCase()) ||
            Number(asset.byte_size) <= 0 ||
            Number(asset.byte_size) > MAX_POSTER_BYTES
          ) {
            return new Response(null, { status: 404 });
          }

          const upstream = await fetchObjectResponse(asset.s3_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          const upstreamSize = Number(
            upstream.headers.get("content-length") ?? "",
          );
          if (
            !ALLOWED_IMAGE_TYPES.has(upstreamType) ||
            (upstreamSize > 0 && upstreamSize !== Number(asset.byte_size))
          ) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": upstreamType,
              "Content-Length": String(asset.byte_size),
              "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
              "Cross-Origin-Resource-Policy": "cross-origin",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          console.error("[bridge] featured poster proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 502 });
        }
      },
    },
  },
});

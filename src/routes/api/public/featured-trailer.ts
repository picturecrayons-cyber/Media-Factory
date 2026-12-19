import { createFileRoute } from "@tanstack/react-router";
import { parseSingleByteRange } from "@/lib/bridge/loop-media-auth";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";

// Public Coming Soon trailer for the featured slate only.
// Allowlisted slugs, trailer-kind assets only — master, screener, documents
// and every other title are never served here. Loop has no loop_titles
// records for these unpublished titles, so its stream-url route cannot
// resolve them; Bridge holds the verified trailer assets. Serving a
// trailer does not imply rights/legal clearance or Loop publication.
const FEATURED_TITLES = new Map([
  ["jananam-1947-pranayam-thudarunnu", "cb8c141dc72d727a53a4f35d8851e100"],
  ["pranayam-1947", "f15e0a5385aaf8365f6ad730de747da0"],
  ["malayalakkara-residency", "858f0ec5a11bc9acd2e9c20266541a3a"],
]);

const MAX_TRAILER_BYTES = 512 * 1024 * 1024;
const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

export const Route = createFileRoute("/api/public/featured-trailer")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const slug = (
            new URL(request.url).searchParams.get("slug") ?? ""
          )
            .toLowerCase()
            .trim();
          const titleId = FEATURED_TITLES.get(slug);
          if (!titleId) return new Response(null, { status: 404 });

          const range = parseSingleByteRange(request.headers.get("range"));
          if (range === undefined) return new Response(null, { status: 416 });

          const sql = await getSql();
          const rows = await sql<{
            s3_key: string;
            content_type: string | null;
            byte_size: number | string;
          }>`
            select coalesce(a.verified_object_key, a.s3_key) as s3_key, a.content_type, a.byte_size
            from bridge_titles t
            join bridge_assets a
              on a.title_id = t.id
             and a.kind = 'trailer'
             and (a.verified_object_key is not null or a.storage_verified_at is not null)
             and a.byte_size > 0
             and a.byte_size <= ${MAX_TRAILER_BYTES}
             and (
               not (to_jsonb(a) ? 'storage_business_state')
               or to_jsonb(a)->>'storage_business_state' = 'ACTIVE'
             )
             and (
               not (to_jsonb(a) ? 'restore_state')
               or to_jsonb(a)->>'restore_state' = 'READY'
             )
             and (
               not (to_jsonb(a) ? 'legal_hold')
               or to_jsonb(a)->>'legal_hold' = 'false'
             )
             and (
               not (to_jsonb(a) ? 'commercial_hold')
               or to_jsonb(a)->>'commercial_hold' = 'false'
             )
            where (t.id = ${titleId} or lower(t.slug) = ${slug})
              and to_jsonb(t)->>'merged_into_title_id' is null
            order by a.created_at desc
            limit 1
          `;

          const asset = rows[0];
          const rawType =
            asset?.content_type?.split(";")[0]?.trim().toLowerCase() || "";
          const assetType =
            rawType === "" || rawType === "application/octet-stream"
              ? "video/mp4"
              : rawType;
          if (
            !asset ||
            !ALLOWED_VIDEO_TYPES.has(assetType) ||
            Number(asset.byte_size) <= 0 ||
            Number(asset.byte_size) > MAX_TRAILER_BYTES
          ) {
            return new Response(null, { status: 404 });
          }

          const upstream = await fetchObjectResponse(
            asset.s3_key,
            undefined,
            range || undefined,
          );
          if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, {
              status: upstream.status === 416 ? 416 : 502,
            });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          const servedType = ALLOWED_VIDEO_TYPES.has(upstreamType)
            ? upstreamType
            : assetType;

          const headers = new Headers({
            "Content-Type": servedType,
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
            "Cross-Origin-Resource-Policy": "cross-origin",
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff",
          });
          for (const name of ["content-length", "content-range"]) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
          }
          if (!headers.has("content-length") && !range) {
            headers.set("Content-Length", String(asset.byte_size));
          }

          return new Response(upstream.body, {
            status: upstream.status === 206 ? 206 : 200,
            headers,
          });
        } catch (error) {
          console.error("[bridge] featured trailer proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 502 });
        }
      },
    },
  },
});

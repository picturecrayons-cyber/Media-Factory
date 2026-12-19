import { createFileRoute } from "@tanstack/react-router";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";
import {
  parseFeaturedPosterVariant,
  rankFeaturedPosterAssets,
} from "@/lib/bridge/featured-poster-variant";

// Public marketing poster for the featured / Coming Soon slate only.
// Allowlisted slugs, poster-kind assets only — master, trailer, documents
// and every other title are never served here. The poster is the owner's
// verified artwork already shown in the title workspace; serving it does
// not imply rights/legal clearance (homepage/Loop badges stay honest).
// Slug -> canonical Bridge title id (same ids as APPROVED_LOOP_TVOD_TITLE_IDS
// in workflow-policy). Matching by id as well as slug: production slug
// values are not guaranteed to equal the marketing slug.
const FEATURED_TITLES = new Map([
  ["jananam-1947-pranayam-thudarunnu", "cb8c141dc72d727a53a4f35d8851e100"],
  ["pranayam-1947", "f15e0a5385aaf8365f6ad730de747da0"],
  ["malayalakkara-residency", "858f0ec5a11bc9acd2e9c20266541a3a"],
]);

const MAX_POSTER_BYTES = 20 * 1024 * 1024;
// Right-sized 480x720 marketing derivatives already in public/. They are
// used only when the owner has not uploaded a web-sized vertical poster:
// serving the 17-18 MB print original made posters look missing on mobile.
// A future right-sized poster_vertical upload automatically takes over.
const STATIC_VERTICAL_POSTERS = new Map([
  ["jananam-1947-pranayam-thudarunnu", "/posters/jananam.jpg"],
  ["pranayam-1947", "/posters/pranayam-1947.jpg"],
]);
// Pranayam's only horizontal artwork is a 7 MB original; the 69 KB static
// vertical derivative serves (slots crop with object-cover + focal point)
// until a right-sized horizontal upload exists.
const STATIC_HORIZONTAL_POSTERS = new Map([
  ["pranayam-1947", "/posters/pranayam-1947.jpg"],
]);
const POSTER_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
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
          const variant = parseFeaturedPosterVariant(
            new URL(request.url).searchParams.get("variant"),
          );
          const titleId = FEATURED_TITLES.get(slug);
          if (!titleId) {
            return new Response(null, { status: 404 });
          }

          const sql = await getSql();
          const rows = await sql<{
            id: string;
            s3_key: string;
            kind: string;
            content_type: string | null;
            byte_size: number | string;
            created_at: string | Date | null;
          }>`
            select a.id, coalesce(a.verified_object_key, a.s3_key) as s3_key, a.kind, a.content_type, a.byte_size, a.created_at
            from bridge_titles t
            join bridge_assets a
              on a.title_id = t.id
             and a.kind in ('poster', 'poster_vertical', 'poster_horizontal', 'thumbnail')
             and a.byte_size > 0
             and a.byte_size <= ${MAX_POSTER_BYTES}
             and (
               not (to_jsonb(a) ? 'storage_business_state')
               or to_jsonb(a)->>'storage_business_state' = 'ACTIVE'
             )
             and (
               not (to_jsonb(a) ? 'restore_state')
               or to_jsonb(a)->>'restore_state' = 'READY'
             )
             and (
               not (to_jsonb(a) ? 'archived_at')
               or to_jsonb(a)->>'archived_at' is null
             )
            where (t.id = ${titleId} or lower(t.slug) = ${slug})
              and to_jsonb(t)->>'merged_into_title_id' is null
            order by a.created_at desc
            limit 24
          `;

          const ranked = rankFeaturedPosterAssets(rows, variant);
          const asset = ranked[0];
          const hasWebKind = (kinds: string[]) =>
            rows.some(
              (row) =>
                kinds.includes(row.kind) &&
                Number(row.byte_size) > 0 &&
                Number(row.byte_size) <= 3 * 1024 * 1024,
            );
          const staticPoster =
            variant === "vertical" && !hasWebKind(["poster_vertical", "poster"])
              ? STATIC_VERTICAL_POSTERS.get(slug)
              : variant === "horizontal" &&
                  !hasWebKind(["poster_horizontal", "thumbnail"])
                ? STATIC_HORIZONTAL_POSTERS.get(slug)
                : undefined;
          if (staticPoster) {
            return new Response(null, {
              status: 302,
              headers: {
                Location: staticPoster,
                "Cache-Control": POSTER_CACHE_CONTROL,
                "Cross-Origin-Resource-Policy": "cross-origin",
              },
            });
          }
          // Stored content_type can be null for verified poster uploads;
          // poster kinds default to image/jpeg (same rule as preview-url).
          const assetType = (
            asset?.content_type?.split(";")[0]?.trim().toLowerCase() ||
            "image/jpeg"
          );
          if (
            !asset ||
            !ALLOWED_IMAGE_TYPES.has(assetType) ||
            Number(asset.byte_size) <= 0 ||
            Number(asset.byte_size) > MAX_POSTER_BYTES
          ) {
            return new Response(null, { status: 404 });
          }

          const etag = `"${variant}-${asset.id}-${asset.byte_size}"`;
          if (request.headers.get("if-none-match") === etag) {
            return new Response(null, {
              status: 304,
              headers: {
                ETag: etag,
                "Cache-Control": POSTER_CACHE_CONTROL,
                "Cross-Origin-Resource-Policy": "cross-origin",
              },
            });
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
          const servedType = ALLOWED_IMAGE_TYPES.has(upstreamType)
            ? upstreamType
            : assetType;
          if (
            upstreamSize > 0 &&
            upstreamSize !== Number(asset.byte_size)
          ) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": servedType,
              "Content-Length": String(asset.byte_size),
              "Cache-Control": POSTER_CACHE_CONTROL,
              "Cross-Origin-Resource-Policy": "cross-origin",
              "X-Content-Type-Options": "nosniff",
              ETag: etag,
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

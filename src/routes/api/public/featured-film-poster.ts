import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";

const FEATURED_FILM_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);
const MAX_POSTER_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export const Route = createFileRoute("/api/public/featured-film-poster")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const titleId = new URL(request.url).searchParams.get("titleId") ?? "";
        if (!FEATURED_FILM_IDS.has(titleId)) return new Response(null, { status: 404 });

        try {
          const sql = await getSql();
          const rows = await sql<{
            s3_key: string;
            content_type: string | null;
            byte_size: number | string | null;
            storage_business_state: string | null;
            restore_state: string | null;
            legal_hold: boolean | null;
            commercial_hold: boolean | null;
          }>`
            select a.s3_key, a.content_type, a.byte_size,
                   to_jsonb(a)->>'storage_business_state' as storage_business_state,
                   to_jsonb(a)->>'restore_state' as restore_state,
                   coalesce((to_jsonb(a)->>'legal_hold')::boolean, false) as legal_hold,
                   coalesce((to_jsonb(a)->>'commercial_hold')::boolean, false) as commercial_hold
            from bridge_titles t
            join bridge_assets a
              on a.title_id = t.id
             and a.s3_key = t.poster_key
             and a.kind in ('poster', 'poster_vertical')
            where t.id = ${titleId}
              and t.archived_at is null
              and t.merged_into_title_id is null
              and t.poster_key is not null
            order by a.created_at desc
            limit 1
          `;
          const asset = rows[0];
          const byteSize = Number(asset?.byte_size ?? 0);
          const contentType = (asset?.content_type ?? "").split(";")[0].trim().toLowerCase();
          if (
            !asset ||
            !ALLOWED_IMAGE_TYPES.has(contentType) ||
            !Number.isSafeInteger(byteSize) ||
            byteSize <= 0 ||
            byteSize > MAX_POSTER_BYTES ||
            (asset.storage_business_state && asset.storage_business_state !== "ACTIVE") ||
            (asset.restore_state && asset.restore_state !== "READY") ||
            asset.legal_hold ||
            asset.commercial_hold
          ) {
            return new Response(null, { status: 404 });
          }

          // Always read through the OCI signer. Never expose an object key or PAR URL.
          const upstream = await fetchObjectResponse(asset.s3_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
          const upstreamSize = Number(upstream.headers.get("content-length") ?? "");
          if (
            upstreamType !== contentType ||
            !ALLOWED_IMAGE_TYPES.has(upstreamType) ||
            upstreamSize !== byteSize
          ) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": upstreamType,
              "Content-Length": String(byteSize),
              "Cache-Control": "public, max-age=300, s-maxage=300",
              "X-Content-Type-Options": "nosniff",
              "Cross-Origin-Resource-Policy": "same-origin",
            },
          });
        } catch (error) {
          console.error("[bridge] featured film poster unavailable", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 502 });
        }
      },
    },
  },
});

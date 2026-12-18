import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";

const MAX_POSTER_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export const Route = createFileRoute("/api/public/market-poster")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const loopTitleId = new URL(request.url).searchParams.get("id");
        if (!loopTitleId || loopTitleId.length > 128) {
          return Response.json({ error: "Invalid listing" }, { status: 400 });
        }

        try {
          const sql = await getSql();
          // public_loop_catalog() is service-role-only and is the authoritative,
          // fail-closed projection of currently published Bridge authorizations.
          const rows = await sql<{
            s3_key: string;
            content_type: string;
            byte_size: number | string;
          }>`
            select a.s3_key, a.content_type, a.byte_size
            from public.public_loop_catalog() c
            join public.loop_titles l
              on l.id::text = c.id and l.bridge_title_id = c.bridge_title_id
            join public.bridge_assets a
              on a.title_id = c.bridge_title_id
             and a.s3_key = l.poster_path
             and a.kind in ('poster', 'poster_vertical')
             and a.byte_size > 0 and a.byte_size <= ${MAX_POSTER_BYTES}
             and a.content_type in ('image/jpeg','image/png','image/webp','image/avif')
             and a.verified_object_key is not null
             and a.storage_provider = 'OCI'
             and a.storage_bucket is not null
             and a.storage_verified_at is not null
             and a.checksum_sha256 ~ '^[a-f0-9]{64}$'
             and a.storage_business_state = 'ACTIVE'
             and a.restore_state = 'READY'
             and a.legal_hold is false
             and a.commercial_hold is false
            where c.id = ${loopTitleId}
              and c.poster_available is true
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
            return new Response(null, { status: 404 });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0].trim().toLowerCase();
          const upstreamSize = Number(upstream.headers.get("content-length") ?? "");
          if (
            upstreamType !== asset.content_type.toLowerCase() ||
            !ALLOWED_IMAGE_TYPES.has(upstreamType) ||
            upstreamSize !== Number(asset.byte_size)
          ) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": upstreamType,
              "Content-Length": String(asset.byte_size),
              "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
              "X-Content-Type-Options": "nosniff",
              "Cross-Origin-Resource-Policy": "same-origin",
            },
          });
        } catch (error) {
          console.error("[bridge] public market poster unavailable", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Poster unavailable" }, { status: 503 });
        }
      },
    },
  },
});

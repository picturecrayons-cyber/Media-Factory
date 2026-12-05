import { createFileRoute } from "@tanstack/react-router";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";

const MAX_POSTER_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export const Route = createFileRoute("/api/loop/poster")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const titleId = new URL(request.url).searchParams.get("titleId")?.trim();
        if (!titleId || titleId.length > 128) return new Response(null, { status: 400 });

        try {
          const sql = await getSql();
          const rows = await sql<{
            verified_object_key: string;
            content_type: string;
            byte_size: number | string;
          }>`
            select a.verified_object_key, a.content_type, a.byte_size
            from bridge_titles t
            join bridge_loop_publications p
              on p.bridge_title_id = t.id
             and p.destination = 'CRAYONS_LOOP'
             and lower(p.authorization_status) = 'authorized'
             and p.approved_at is not null
             and p.revoked_at is null
             and p.window_start <= now()
             and p.window_end > now()
             and p.exploitation_models @> ARRAY['PROMOTIONAL']::text[]
             and p.metadata->>'publicationKind' = 'PROMOTIONAL'
            join bridge_rights_grants g
              on g.id::text = p.metadata->>'rightsGrantId'
             and g.title_id = t.id
             and g.status = 'VALID'
             and g.promotional_rights is true
             and g.window_start is not null
             and g.window_end is not null
             and g.window_start <= p.window_start
             and g.window_end >= p.window_end
             and (
               g.territories ? 'WORLDWIDE'
               or g.territories ? 'GLOBAL'
               or g.territories ? 'ALL'
               or g.territories ? '*'
             )
             and (
               g.languages ? upper(t.language)
               or g.languages ? t.language
               or g.languages ? 'ALL'
               or g.languages ? '*'
             )
             and (
               g.media ? 'CRAYONS_LOOP'
               or g.media ? 'OTT'
               or g.media ? 'STREAMING'
               or g.media ? 'DIGITAL'
               or g.media ? 'ALL'
               or g.media ? '*'
             )
             and (
               not (g.media ?| array['SVOD','TVOD','AVOD','FREE','PROMOTIONAL'])
               or g.media ? 'PROMOTIONAL'
             )
            join bridge_legal_cases l
              on l.title_id = t.id
             and l.status = 'APPROVED'
             and l.evidence->0->>'grantId' = g.id::text
            join bridge_assets a
              on a.id::text = p.metadata->>'posterAssetId'
             and a.title_id = t.id
             and a.s3_key = t.poster_key
             and a.kind in ('poster', 'poster_vertical')
             and a.verified_object_key is not null
             and a.storage_verified_at is not null
             and a.checksum_sha256 is not null
             and a.content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif')
             and a.byte_size > 0
             and a.byte_size <= ${MAX_POSTER_BYTES}
             and a.storage_business_state = 'ACTIVE'
             and a.restore_state = 'READY'
            where t.id = ${titleId}
              and t.archived_at is null
              and exists (
                select 1 from bridge_qc_cases q
                where q.title_id = t.id
                  and q.status = 'PASSED'
                  and q.reviewer_findings->0->>'posterKey' = t.poster_key
              )
            limit 1
          `;
          const asset = rows[0];
          if (!asset || !ALLOWED_IMAGE_TYPES.has(asset.content_type.toLowerCase())) {
            return new Response(null, { status: 404 });
          }
          const upstream = await fetchObjectResponse(asset.verified_object_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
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
              "Cache-Control": "public, max-age=60, stale-while-revalidate=30",
              "Access-Control-Allow-Origin": "https://crayonsloop.in",
              "Cross-Origin-Resource-Policy": "cross-origin",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          console.error("[bridge] public promotional poster proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 502 });
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";

const MAX_POSTER_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

/** Public poster proxy. It can return only the currently authorized, verified poster asset. */
export const Route = createFileRoute("/api/loop/poster")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const titleId = new URL(request.url).searchParams.get("titleId");
          if (!titleId || titleId.length > 128) return new Response(null, { status: 404 });
          const sql = await getSql();
          const rows = await sql<{
            object_key: string;
            content_type: string;
            byte_size: number | string;
            storage_bucket: string;
          }>`
            select t.poster_key as object_key, a.content_type, a.byte_size, a.storage_bucket
            from bridge_titles t
            join bridge_assets a
              on a.title_id = t.id
             and a.kind in ('poster', 'poster_vertical')
             and t.poster_key = a.s3_key || '.verified/' || a.id
             and a.byte_size > 0
             and a.byte_size <= ${MAX_POSTER_BYTES}
             and a.content_type is not null
             and a.verified_object_key = t.poster_key
             and a.checksum_sha256 is not null
             and a.storage_verified_at is not null
             and a.storage_provider = 'oci'
             and a.storage_bucket is not null
             and a.storage_business_state = 'ACTIVE'
             and a.restore_state = 'READY'
             and a.legal_hold = false
             and a.commercial_hold = false
            join bridge_loop_publications p on p.bridge_title_id = t.id
            join loop_titles l on l.id = p.loop_title_id
            where t.id = ${titleId}
              and p.destination = 'CRAYONS_LOOP'
              and p.authorization_status = 'AUTHORIZED'
              and (p.window_start is null or p.window_start <= now())
              and (p.window_end is null or p.window_end >= now())
              and l.status in ('COMING_SOON', 'PUBLISHED')
              and l.is_listed = true and l.is_published = true
              and exists (
                select 1 from bridge_qc_cases q
                where q.title_id = t.id and q.status = 'PASSED'
                  and q.reviewer_findings->0->>'masterKey' = t.master_key
                  and q.reviewer_findings->0->>'posterKey' = t.poster_key
              )
              and exists (
                select 1 from bridge_legal_cases lc
                where lc.title_id = t.id and lc.status = 'APPROVED'
                  and lc.rights_grant_id::text = p.metadata->>'rightsGrantId'
              )
              and exists (
                select 1 from bridge_rights_grants rg
                where rg.id::text = p.metadata->>'rightsGrantId'
                  and rg.title_id = t.id and rg.status = 'VALID'
                  and (rg.window_start is null or rg.window_start <= p.window_start)
                  and (rg.window_end is null or rg.window_end >= p.window_end)
              )
              and (
                l.status = 'COMING_SOON'
                or exists (
                  select 1 from bridge_title_gate_certifications g
                  where g.title_id = t.id
                    and g.ott_preparation_status = 'READY'
                    and g.packaging_status = 'COMPLETE'
                    and g.curation_status = 'APPROVED'
                    and g.delivery_status = 'READY'
                )
              )
            limit 1
          `;
          const asset = rows[0];
          if (!asset || !ALLOWED_IMAGE_TYPES.has(asset.content_type.toLowerCase()) ||
              Number(asset.byte_size) <= 0 || Number(asset.byte_size) > MAX_POSTER_BYTES) {
            return new Response(null, { status: 404 });
          }
          const upstream = await fetchObjectResponse(asset.object_key, asset.storage_bucket);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
          const upstreamSize = Number(upstream.headers.get("content-length") ?? "");
          if (upstreamType !== asset.content_type.toLowerCase() ||
              !ALLOWED_IMAGE_TYPES.has(upstreamType) || upstreamSize !== Number(asset.byte_size)) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }
          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": upstreamType,
              "Content-Length": String(asset.byte_size),
              "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
              "Cross-Origin-Resource-Policy": "cross-origin",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          console.error("[loop] public poster proxy failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 502 });
        }
      },
    },
  },
});

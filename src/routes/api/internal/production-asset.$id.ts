import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { requireVerifiedActor, resolveBridgeUserId } from "@/lib/bridge/session";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";

const MAX_PREVIEW_BYTES = 30 * 1024 * 1024;
const PREVIEW_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

function safeFilename(value: string) {
  return value.replace(/[\r\n"]/g, "_").replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120) || "evidence";
}

export const Route = createFileRoute("/api/internal/production-asset/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          assertSameSiteRequest();
          const bearerToken = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
          if (!bearerToken) return Response.json({ error: "Unauthorized" }, { status: 401 });

          const user = await requireUser(bearerToken);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          if (actor.internalRole !== "legal_reviewer") return new Response(null, { status: 404 });

          const assetId = params.id;
          if (!/^[0-9a-f-]{36}$/i.test(assetId)) return Response.json({ error: "Invalid asset" }, { status: 400 });

          const bridgeUserId = await resolveBridgeUserId(user.id);
          const sql = await getSql();
          const rows = await sql<{
            id: string;
            title_id: string;
            owner_user_id: string;
            file_name: string;
            file_path: string;
            file_size: number | string;
            content_type: string | null;
            uploaded_by: string | null;
          }>`
            select a.id::text, a.title_id, t.owner_user_id, a.file_name, a.file_path,
                   a.file_size, a.content_type, a.uploaded_by
            from bridge_production_assets a
            join bridge_titles t on t.id = a.title_id
            where a.id = ${assetId}::uuid
            limit 1
          `;
          const asset = rows[0];
          if (!asset) return new Response(null, { status: 404 });

          // Never allow an uploader or title owner to act as the independent evidence reviewer.
          if (asset.uploaded_by === user.id || asset.uploaded_by === bridgeUserId ||
              asset.owner_user_id === user.id || asset.owner_user_id === bridgeUserId) {
            return new Response(null, { status: 403 });
          }

          const size = Number(asset.file_size);
          const contentType = (asset.content_type ?? "").split(";")[0].trim().toLowerCase();
          const expectedPrefix = `bridge/${asset.owner_user_id}/${asset.title_id}/`;
          if (
            !Number.isSafeInteger(size) || size <= 0 || size > MAX_PREVIEW_BYTES ||
            !PREVIEW_TYPES.has(contentType) ||
            !asset.file_path.startsWith(expectedPrefix) ||
            asset.file_path.includes("..")
          ) return new Response(null, { status: 415 });

          const upstream = await fetchObjectResponse(asset.file_path);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: upstream.status === 404 ? 404 : 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
          const upstreamSize = Number(upstream.headers.get("content-length") ?? "");
          if (upstreamType !== contentType || upstreamSize !== size) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          // Record successful, authorized access before releasing the private stream.
          await sql`
            insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
            values (
              ${bridgeUserId},
              'legal.evidence_asset_viewed',
              'bridge_title',
              ${asset.title_id},
              ${JSON.stringify({ assetId: asset.id, contentType, byteSize: size })}::jsonb
            )
          `;

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(size),
              "Content-Disposition": `inline; filename="${safeFilename(asset.file_name)}"`,
              "Cache-Control": "private, no-store, max-age=0",
              "Pragma": "no-cache",
              "Vary": "Authorization",
              "Cross-Origin-Resource-Policy": "same-origin",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
            },
          });
        } catch (error) {
          if (error instanceof UnauthorizedError) return Response.json({ error: "Unauthorized" }, { status: 401 });
          if (error instanceof CrossSiteRequestError) return Response.json({ error: "Forbidden" }, { status: 403 });
          console.error("[bridge] private legal evidence preview failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Evidence preview unavailable" }, { status: 502 });
        }
      },
    },
  },
});

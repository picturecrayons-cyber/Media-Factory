import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { assertPermission, canOperateOnTitle, canReadTitle } from "@/lib/bridge/rbac";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { downloadDecision } from "@/lib/bridge/delivery-policy";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";
import { loadTitle } from "@/lib/bridge/titles";

async function hasLicenseEntitlement(userId: string, titleId: string): Promise<boolean> {
  const sql = await getSql();
  const rows = await sql<{ n: number }>`
    select count(*)::int as n from bridge_entitlements
    where user_id = ${userId} and title_id = ${titleId} and access_type = 'license'
  `;
  return Number(rows[0]?.n ?? 0) > 0;
}

export const Route = createFileRoute("/api/bridge/asset")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          assertSameSiteRequest();
          const authorization = request.headers.get("authorization") ?? "";
          const bearerToken = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
          if (!bearerToken) return new Response(null, { status: 401 });

          const user = await requireUser(bearerToken);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          assertPermission(actor, "asset.sign_download");

          const assetId = new URL(request.url).searchParams.get("id");
          if (!assetId || !/^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(assetId)) {
            return new Response(null, { status: 404 });
          }

          const sql = await getSql();
          const rows = await sql<{
            id: string;
            title_id: string;
            kind: string;
            s3_key: string;
            content_type: string | null;
            byte_size: number | null;
          }>`
            select id, title_id, kind, s3_key, content_type, byte_size
            from bridge_assets
            where id = ${assetId} and byte_size > 0
            limit 1
          `;
          const asset = rows[0];
          if (!asset || !asset.content_type || !Number.isSafeInteger(Number(asset.byte_size)) || Number(asset.byte_size) <= 0) {
            return new Response(null, { status: 404 });
          }

          const title = await loadTitle(asset.title_id);
          if (!title || !canReadTitle(actor, title)) return new Response(null, { status: 404 });

          // Studio access is granted only through the server-resolved active
          // organization membership on the actor and the canonical title scope.
          const actorOwnsTitle = canOperateOnTitle(actor, title, "asset.sign_download", "asset.sign_download");
          const entitled = await hasLicenseEntitlement(actor.userId, title.id);
          const decision = downloadDecision({
            kind: asset.kind,
            actorIsOwner: actorOwnsTitle,
            actorIsInternal: Boolean(actor.internalRole),
            accountType: actor.accountType,
            hasLicenseEntitlement: entitled,
          });
          if (!decision.allow) return new Response(null, { status: 404 });

          const upstream = await fetchObjectResponse(asset.s3_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }

          const contentType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0].trim().toLowerCase();
          const contentLength = Number(upstream.headers.get("content-length") ?? "");
          if (
            contentType !== asset.content_type.toLowerCase() ||
            contentLength !== Number(asset.byte_size)
          ) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(asset.byte_size),
              "Content-Disposition": "inline",
              "Cache-Control": "private, no-store",
              "Vary": "Authorization",
              "Cross-Origin-Resource-Policy": "same-origin",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          if (error instanceof UnauthorizedError) return new Response(null, { status: 401 });
          if (error instanceof CrossSiteRequestError) return new Response(null, { status: 403 });
          console.error("[bridge] private asset stream failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return new Response(null, { status: 404 });
        }
      },
    },
  },
});

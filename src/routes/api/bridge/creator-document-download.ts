import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { canReadLegalReviewData, canReadTitle } from "@/lib/bridge/rbac";
import { requireVerifiedActor } from "@/lib/bridge/session";
import type { TitleStatus } from "@/lib/bridge/types";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { writeAudit } from "@/lib/bridge/audit";
import { getSql } from "@/lib/db";

const MAX_CREATOR_DOCUMENT_BYTES = 50 * 1024 * 1024;

function safeDownloadName(value: string) {
  const name = value.replace(/[\r\n\0"]/g, "_").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  return name.toLowerCase().endsWith(".pdf") ? name : "creator-evidence.pdf";
}

export const Route = createFileRoute("/api/bridge/creator-document-download")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          assertSameSiteRequest();
          const authorization = request.headers.get("authorization") ?? "";
          const bearerToken = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
          if (!bearerToken) return Response.json({ error: "Unauthorized" }, { status: 401 });

          const user = await requireUser(bearerToken);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);

          const url = new URL(request.url);
          const documentId = url.searchParams.get("documentId")?.trim() ?? "";
          const titleId = url.searchParams.get("titleId")?.trim() ?? "";
          if (!documentId || documentId.length > 160 || !titleId || titleId.length > 128) {
            return Response.json({ error: "Invalid document request" }, { status: 400 });
          }

          const sql = await getSql();
          const rows = await sql<{
            id: string;
            title_id: string;
            owner_user_id: string;
            owner_account_type: string;
            owner_organization_id: string | null;
            document_type: string;
            file_name: string;
            content_type: string;
            byte_size: number | string | null;
            storage_key: string;
            status: string;
            revoked_at: string | Date | null;
          }>`
            select d.id, dl.title_id, d.owner_user_id, d.owner_account_type,
                   d.owner_organization_id, d.document_type, d.file_name,
                   d.content_type, d.byte_size, d.storage_key, d.status, d.revoked_at
            from public.bridge_creator_documents d
            join public.bridge_title_document_links dl on dl.document_id = d.id
            join public.bridge_titles t on t.id = dl.title_id
            where d.id = ${documentId}
              and dl.title_id = ${titleId}
              and dl.evidence_type = d.document_type
              and d.status = 'VERIFIED'
              and d.revoked_at is null
              and d.byte_size > 0
              and d.byte_size <= ${MAX_CREATOR_DOCUMENT_BYTES}
              and d.content_type = 'application/pdf'
              and d.owner_account_type = t.owner_account_type
              and (
                d.owner_user_id = t.owner_user_id
                or (
                  t.owner_account_type = 'studio'
                  and d.owner_organization_id is not null
                  and d.owner_organization_id = t.owner_organization_id
                )
              )
              and to_jsonb(t)->>'merged_into_title_id' is null
            limit 1
          `;
          const document = rows[0];
          if (!document) return new Response(null, { status: 404 });

          const titleRows = await sql<{
            id: string;
            owner_user_id: string;
            owner_account_type: "independent_creator" | "studio" | "buyer" | "investor";
            owner_organization_id: string | null;
            status: string;
          }>`
            select id, owner_user_id, owner_account_type, owner_organization_id, status
            from public.bridge_titles where id = ${titleId} limit 1
          `;
          const title = titleRows[0];
          if (!title || !canReadTitle(actor, {
            ownerUserId: title.owner_user_id,
            ownerAccountType: title.owner_account_type,
            ownerOrganizationId: title.owner_organization_id,
            status: title.status as TitleStatus,
          })) return new Response(null, { status: 404 });

          // Owners/collaborators may read their own linked evidence. Internal
          // staff must hold the dedicated legal-review data permission; generic
          // catalog, QC, finance, or viewer access is insufficient.
          if (actor.internalRole) {
            if (!canReadLegalReviewData(actor)) return new Response(null, { status: 403 });
          } else {
            const ownsDocument = document.owner_user_id === actor.userId;
            const sameStudio = actor.accountType === "studio" &&
              actor.organizationId &&
              document.owner_account_type === "studio" &&
              document.owner_organization_id === actor.organizationId &&
              title.owner_organization_id === actor.organizationId;
            if (!ownsDocument && !sameStudio) return new Response(null, { status: 404 });
          }

          const expectedBytes = Number(document.byte_size);
          if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes > MAX_CREATOR_DOCUMENT_BYTES) {
            return new Response(null, { status: 404 });
          }

          const upstream = await fetchObjectResponse(document.storage_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }
          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0].trim().toLowerCase();
          const upstreamBytes = Number(upstream.headers.get("content-length") ?? "");
          if (upstreamType !== "application/pdf" || upstreamBytes !== expectedBytes) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          await writeAudit({
            actorUserId: actor.userId,
            action: "creator_document.download_authorized",
            entityType: "bridge_creator_document",
            entityId: document.id,
            metadata: {
              titleId: document.title_id,
              documentType: document.document_type,
              byteSize: expectedBytes,
              contentType: "application/pdf",
            },
          });

          const filename = safeDownloadName(document.file_name);
          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Length": String(expectedBytes),
              "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(document.file_name)}`,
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
          console.error("[bridge] creator document download failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Document unavailable" }, { status: 502 });
        }
      },
    },
  },
});

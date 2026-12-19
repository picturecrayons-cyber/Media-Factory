import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { hasPermission } from "@/lib/bridge/rbac";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { loadTitle } from "@/lib/bridge/titles";
import { writeAudit } from "@/lib/bridge/audit";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { getSql } from "@/lib/db";
import {
  JANANAM_DOCUMENT_ID,
  JANANAM_TITLE_ID,
  isJananamDocumentRecordEligible,
  isPdfResponseCompatible,
  pdfContentDisposition,
} from "@/lib/bridge/creator-document-download";

export const Route = createFileRoute("/api/internal/creator-document")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        let actorUserId: string | null = null;
        const auditDenied = async (reason: string, status: number) => {
          if (actorUserId) {
            await writeAudit({
              actorUserId,
              action: "creator_document.download_denied",
              entityType: "bridge_creator_document",
              entityId: JANANAM_DOCUMENT_ID,
              metadata: { titleId: JANANAM_TITLE_ID, reason },
            });
          }
          return Response.json({ error: "Document unavailable" }, { status });
        };

        try {
          assertSameSiteRequest();
          const authorization = request.headers.get("authorization") ?? "";
          const bearerToken = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
          if (!bearerToken) return Response.json({ error: "Unauthorized" }, { status: 401 });

          const user = await requireUser(bearerToken);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          actorUserId = actor.userId;

          if (
            !["legal_reviewer", "super_admin"].includes(actor.internalRole ?? "") ||
            !hasPermission(actor, "title.rights_review")
          ) {
            return await auditDenied("missing_rights_review_permission", 403);
          }

          const title = await loadTitle(JANANAM_TITLE_ID);
          if (!title || title.status !== "RIGHTS_REVIEW") {
            return await auditDenied("title_not_in_rights_review", 404);
          }

          const sql = await getSql();
          if (actor.internalRole === "legal_reviewer") {
            const assignments = await sql<{ assigned: boolean }>`select exists (
              select 1
              from bridge_title_legal_reviewer_assignments
              where title_id = ${JANANAM_TITLE_ID}
                and reviewer_user_id = ${actor.userId}
                and reviewer_role in ('LEGAL','RIGHTS')
                and status = 'ACTIVE'
            ) as assigned`;
            if (!assignments[0]?.assigned) {
              return await auditDenied("missing_active_title_reviewer_assignment", 403);
            }
          }

          const rows = await sql<{
            id: string;
            owner_user_id: string;
            owner_account_type: string;
            owner_organization_id: string | null;
            created_by: string;
            file_name: string;
            content_type: string;
            byte_size: number | string | null;
            storage_key: string;
            status: string;
            revoked_at: string | Date | null;
            title_owner_user_id: string;
            title_owner_account_type: string;
            title_owner_organization_id: string | null;
            studio_scope_active: boolean;
          }>`select
              d.id, d.owner_user_id, d.owner_account_type, d.owner_organization_id, d.created_by,
              d.file_name, d.content_type, d.byte_size, d.storage_key, d.status, d.revoked_at,
              t.owner_user_id as title_owner_user_id,
              t.owner_account_type as title_owner_account_type,
              t.owner_organization_id as title_owner_organization_id,
              (
                t.owner_account_type = 'studio'
                and exists (
                  select 1 from bridge_organizations o
                  where o.id = t.owner_organization_id and o.status = 'active'
                )
                and exists (
                  select 1 from bridge_organization_memberships m
                  where m.organization_id = t.owner_organization_id
                    and m.user_id = t.owner_user_id
                    and m.status = 'active'
                )
              ) as studio_scope_active
            from bridge_creator_documents d
            join bridge_title_document_links dl
              on dl.document_id = d.id and dl.title_id = ${JANANAM_TITLE_ID}
            join bridge_titles t on t.id = dl.title_id
            where d.id = ${JANANAM_DOCUMENT_ID}
            order by dl.created_at desc
            limit 1`;

          const document = rows[0];
          if (!document || !isJananamDocumentRecordEligible(document, actor.userId)) {
            return await auditDenied("document_scope_or_metadata_check_failed", 404);
          }

          const upstream = await fetchObjectResponse(document.storage_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            await writeAudit({
              actorUserId: actor.userId,
              action: "creator_document.download_failed",
              entityType: "bridge_creator_document",
              entityId: JANANAM_DOCUMENT_ID,
              metadata: { titleId: JANANAM_TITLE_ID, reason: "oci_object_unavailable" },
            });
            return Response.json({ error: "Document unavailable" }, { status: 502 });
          }

          const expectedBytes = Number(document.byte_size);
          if (
            !isPdfResponseCompatible(
              upstream.headers.get("content-type"),
              upstream.headers.get("content-length"),
              expectedBytes,
            )
          ) {
            await upstream.body.cancel();
            await writeAudit({
              actorUserId: actor.userId,
              action: "creator_document.download_failed",
              entityType: "bridge_creator_document",
              entityId: JANANAM_DOCUMENT_ID,
              metadata: { titleId: JANANAM_TITLE_ID, reason: "upstream_metadata_mismatch" },
            });
            return Response.json({ error: "Document unavailable" }, { status: 502 });
          }

          // Fail closed if the append-only access audit cannot be written.
          await writeAudit({
            actorUserId: actor.userId,
            action: "creator_document.download_stream_started",
            entityType: "bridge_creator_document",
            entityId: JANANAM_DOCUMENT_ID,
            metadata: {
              titleId: JANANAM_TITLE_ID,
              contentType: "application/pdf",
              byteSize: expectedBytes,
            },
          });

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Length": String(expectedBytes),
              "Content-Disposition": pdfContentDisposition(document.file_name),
              "Cache-Control": "private, no-store, max-age=0",
              "Pragma": "no-cache",
              "Vary": "Authorization",
              "Cross-Origin-Resource-Policy": "same-origin",
              "X-Content-Type-Options": "nosniff",
              "Referrer-Policy": "no-referrer",
              "Content-Security-Policy": "sandbox",
            },
          });
        } catch (error) {
          if (error instanceof UnauthorizedError) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          if (error instanceof CrossSiteRequestError) {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
          console.error("[bridge] private creator document stream failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Document unavailable" }, { status: 502 });
        }
      },
    },
  },
});

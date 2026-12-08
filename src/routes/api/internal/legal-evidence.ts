import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { canRetrieveLegalEvidence } from "@/lib/bridge/legal-evidence-policy";
import { writeAudit } from "@/lib/bridge/audit";
import { getSql } from "@/lib/db";

export const Route = createFileRoute("/api/internal/legal-evidence")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          assertSameSiteRequest();
          const authorization = request.headers.get("authorization") ?? "";
          const bearerToken = /^Bearer\\s+(.+)$/i.exec(authorization)?.[1];
          if (!bearerToken) return Response.json({ error: "Unauthorized" }, { status: 401 });

          const user = await requireUser(bearerToken);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          const params = new URL(request.url).searchParams;
          const titleId = params.get("titleId");
          const documentId = params.get("documentId");
          if (!titleId || titleId.length > 128 || !documentId || documentId.length > 128) {
            return Response.json({ error: "Invalid evidence reference" }, { status: 400 });
          }

          const sql = await getSql();
          const rows = await sql<{
            title_id: string;
            owner_user_id: string;
            owner_organization_id: string | null;
            document_id: string;
            file_name: string;
            document_type: string;
            content_type: string;
            byte_size: number | string | null;
            storage_key: string;
            evidence_type: string;
            has_active_assignment: boolean;
          }>`
            select
              t.id as title_id, t.owner_user_id, t.owner_organization_id,
              d.id as document_id, d.file_name, d.document_type, d.content_type,
              d.byte_size, d.storage_key, l.evidence_type,
              exists (
                select 1 from bridge_legal_title_assignments a
                where a.title_id = t.id
                  and a.reviewer_user_id = ${actor.userId}
                  and a.status = 'ACTIVE'
              ) as has_active_assignment
            from bridge_titles t
            join bridge_title_document_links l on l.title_id = t.id
            join bridge_creator_documents d on d.id = l.document_id
            where t.id = ${titleId}
              and d.id = ${documentId}
              and d.status = 'VERIFIED'
              and d.revoked_at is null
            limit 1
          `;
          const evidence = rows[0];
          if (!evidence || !canRetrieveLegalEvidence(actor, {
            ownerUserId: evidence.owner_user_id,
            ownerOrganizationId: evidence.owner_organization_id,
          }, evidence.has_active_assignment)) {
            return new Response(null, { status: 404 });
          }

          if (
            evidence.content_type.toLowerCase() !== "application/pdf" ||
            !evidence.storage_key.startsWith("bridge-private/creator-documents/") ||
            evidence.storage_key.split("/").some(part => part === "." || part === "..") ||
            !Number.isSafeInteger(Number(evidence.byte_size)) ||
            Number(evidence.byte_size) <= 0
          ) {
            return new Response(null, { status: 404 });
          }

          const { signDownload } = await import("@/lib/bridge/aws-object-storage.server");
          const signed = await signDownload({
            key: evidence.storage_key,
            expiresIn: 60,
            responseContentType: "application/pdf",
            responseContentDisposition: 'inline; filename="legal-evidence.pdf"',
            responseCacheControl: "private, no-store, max-age=0",
          });

          await writeAudit({
            actorUserId: actor.userId,
            action: "legal_evidence.download_authorized",
            entityType: "bridge_creator_document",
            entityId: evidence.document_id,
            metadata: {
              titleId: evidence.title_id,
              evidenceType: evidence.evidence_type,
              documentType: evidence.document_type,
              byteSize: Number(evidence.byte_size),
              accessRole: actor.internalRole,
              signedUrlLifetimeSeconds: 60,
            },
          });

          // Only a 60-second signed GET is issued. The storage key and signed URL
          // are never returned in JSON or written to the audit log.
          return new Response(null, {
            status: 302,
            headers: {
              Location: signed.url,
              "Cache-Control": "private, no-store, max-age=0",
              "Referrer-Policy": "no-referrer",
              "X-Content-Type-Options": "nosniff",
              "Cross-Origin-Resource-Policy": "same-site",
            },
          });
        } catch (error) {
          if (error instanceof UnauthorizedError) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          if (error instanceof CrossSiteRequestError) {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
          console.error("[bridge] legal evidence download failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Legal evidence unavailable" }, { status: 502 });
        }
      },
    },
  },
});

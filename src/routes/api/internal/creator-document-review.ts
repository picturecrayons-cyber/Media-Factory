import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";
import { writeAudit } from "@/lib/bridge/audit";
import { getSql } from "@/lib/db";

// This endpoint is intentionally pinned to the one document approved for this
// private review. It is not a general-purpose Creator Document download API.
const REVIEW_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";
const REVIEW_DOCUMENT_ID = "244744f621d05980138f7832729206e1";
const EXPECTED_FILE_NAME = "scaned document.pdf";
const MAX_REVIEW_BYTES = 25 * 1024 * 1024;

export const Route = createFileRoute("/api/internal/creator-document-review")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        let upstream: Response | null = null;
        try {
          assertSameSiteRequest();

          const authorization = request.headers.get("authorization") ?? "";
          const bearerToken = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
          if (!bearerToken) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          const user = await requireUser(bearerToken);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);

          // Legal evidence retrieval is restricted to the verified Global Super
          // Admin identity. Studio Admin, Legal Reviewer, QC and creator roles
          // cannot use this one-off founder review endpoint.
          if (actor.accountType !== "independent_creator" || actor.internalRole !== "super_admin") {
            return new Response(null, { status: 403 });
          }

          const requestedId = new URL(request.url).searchParams.get("documentId");
          if (requestedId !== REVIEW_DOCUMENT_ID) {
            return new Response(null, { status: 404 });
          }

          const sql = await getSql();
          const rows = await sql<{
            id: string;
            title_id: string;
            file_name: string;
            content_type: string;
            byte_size: number | string | null;
            storage_key: string;
            status: string;
          }>`
            select d.id, l.title_id, d.file_name, d.content_type, d.byte_size,
                   d.storage_key, d.status
            from bridge_creator_documents d
            join bridge_title_document_links l on l.document_id = d.id
            where d.id = ${REVIEW_DOCUMENT_ID}
              and l.title_id = ${REVIEW_TITLE_ID}
              and upper(l.evidence_type) = 'OWNERSHIP_CHAIN_OF_TITLE'
              and upper(d.document_type) = 'OWNERSHIP_CHAIN_OF_TITLE'
              and upper(d.status) = 'VERIFIED'
              and d.revoked_at is null
            limit 1
          `;
          const document = rows[0];
          const byteSize = Number(document?.byte_size);
          if (
            !document ||
            document.id !== REVIEW_DOCUMENT_ID ||
            document.title_id !== REVIEW_TITLE_ID ||
            document.file_name !== EXPECTED_FILE_NAME ||
            document.content_type.toLowerCase() !== "application/pdf" ||
            !Number.isSafeInteger(byteSize) ||
            byteSize <= 0 ||
            byteSize > MAX_REVIEW_BYTES
          ) {
            return new Response(null, { status: 404 });
          }

          // The private storage key is used only server-side. Never return it,
          // OCI credentials, or a pre-authenticated Object Storage URL.
          upstream = await fetchObjectResponse(document.storage_key);
          if (!upstream.ok || !upstream.body) {
            await upstream.body?.cancel();
            return new Response(null, { status: 502 });
          }

          const upstreamType = (upstream.headers.get("content-type") ?? "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          const upstreamSize = Number(upstream.headers.get("content-length") ?? "");
          if (upstreamType !== "application/pdf" || upstreamSize !== byteSize) {
            await upstream.body.cancel();
            return new Response(null, { status: 502 });
          }

          // Record the authorized stream before releasing any document bytes.
          // If audit persistence fails, fail closed and do not return the PDF.
          await writeAudit({
            actorUserId: actor.userId,
            action: "creator_document.private_review_stream_authorized",
            entityType: "bridge_creator_document",
            entityId: REVIEW_DOCUMENT_ID,
            metadata: {
              titleId: REVIEW_TITLE_ID,
              purpose: "founder_private_ownership_evidence_review",
              result: "upstream_metadata_validated",
              byteSize,
              contentType: "application/pdf",
            },
          });

          return new Response(upstream.body, {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Length": String(byteSize),
              "Content-Disposition": 'inline; filename="scaned document.pdf"',
              "Cache-Control": "private, no-store, max-age=0",
              "Pragma": "no-cache",
              "Vary": "Authorization",
              "Cross-Origin-Resource-Policy": "same-origin",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "sandbox; default-src 'none'",
            },
          });
        } catch (error) {
          await upstream?.body?.cancel().catch(() => undefined);
          if (error instanceof UnauthorizedError) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          if (error instanceof CrossSiteRequestError) {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
          console.error("[bridge] private creator document review stream failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Private document unavailable" }, { status: 502 });
        }
      },
    },
  },
});

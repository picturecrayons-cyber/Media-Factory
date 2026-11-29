import { randomUUID } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { getSql } from "@/lib/db";
import { signUpload, signDownload, verifyObjectSha256 } from "@/lib/bridge/oci-object-storage.server";

const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;
const EVIDENCE_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);
const CLAIM_STATUSES = new Set(["PENDING", "UNDER_REVIEW", "NEEDS_INFORMATION", "REJECTED", "APPROVED"]);
const RELATIONSHIPS = new Set(["RIGHTSHOLDER", "AUTHORIZED_REPRESENTATIVE", "PRODUCER", "SUCCESSOR", "OTHER"]);
const EVIDENCE_CATEGORIES = new Set(["AGREEMENT", "RIGHTS_CERTIFICATE", "IDENTITY_AUTHORITY", "PAYMENT_RECORD", "CORRESPONDENCE", "OTHER"]);

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function boundedString(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
}
function isLegalReviewer(actor: { internalRole: string | null; emailVerified: boolean }) {
  return actor.emailVerified && (actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin");
}
function isClaimant(actor: { accountType: string; internalRole: string | null; emailVerified: boolean }) {
  return actor.emailVerified && !actor.internalRole &&
    (actor.accountType === "independent_creator" || actor.accountType === "studio");
}
function privateHeaders() {
  return {
    "Cache-Control": "no-store, private",
    "Vary": "Authorization",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

export const Route = createFileRoute("/api/claims")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          assertSameSiteRequest();
          const token = /^Bearer\\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
          if (!token) return jsonError("Unauthorized", 401);
          const user = await requireUser(token);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          const url = new URL(request.url);
          const claimId = url.searchParams.get("claimId");
          const evidenceId = url.searchParams.get("evidenceId");
          const sql = await getSql();

          if (evidenceId) {
            if (!isLegalReviewer(actor)) return jsonError("Not found", 404);
            const rows = await sql<{ object_key: string }>`
              select e.object_key
              from bridge_independent_title_claim_evidence e
              where e.id = ${evidenceId}::uuid and e.verification_status = 'VERIFIED'
              limit 1
            `;
            if (!rows[0]) return jsonError("Evidence not found", 404);
            const signed = await signDownload({ key: rows[0].object_key, expiresIn: 120 });
            return Response.json({ url: signed.url, expiresIn: 120 }, { headers: privateHeaders() });
          }

          if (isLegalReviewer(actor) && url.searchParams.get("reviewQueue") === "true") {
            const rows = await sql`
              select c.id, c.title_id, t.title as title_name, c.claimant_user_id,
                c.claimant_account_type, c.claimed_relationship, c.claimed_rights_scope,
                c.status, c.submitted_at, c.updated_at
              from bridge_independent_title_claims c
              join bridge_titles t on t.id = c.title_id
              where c.status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION')
              order by c.submitted_at asc
              limit 100
            `;
            return Response.json({ claims: rows }, { headers: privateHeaders() });
          }

          if (claimId) {
            const rows = await sql<{
              id: string; title_id: string; status: string; claimed_relationship: string;
              submitted_at: string; updated_at: string;
            }>`
              select id, title_id, status, claimed_relationship, submitted_at, updated_at
              from bridge_independent_title_claims
              where id = ${claimId}::uuid and claimant_user_id = ${actor.userId}
              limit 1
            `;
            if (!rows[0]) return jsonError("Claim not found", 404);
            return Response.json({ claim: rows[0] }, { headers: privateHeaders() });
          }

          if (!isClaimant(actor)) return jsonError("Forbidden", 403);
          const claims = await sql`
            select id, title_id, status, claimed_relationship, submitted_at, updated_at
            from bridge_independent_title_claims
            where claimant_user_id = ${actor.userId}
            order by submitted_at desc
            limit 100
          `;
          return Response.json({ claims }, { headers: privateHeaders() });
        } catch (error) {
          if (error instanceof UnauthorizedError) return jsonError("Unauthorized", 401);
          if (error instanceof CrossSiteRequestError) return jsonError("Forbidden", 403);
          console.error("[bridge-claims] GET failed", { errorType: error instanceof Error ? error.name : "unknown" });
          return jsonError("Claims service unavailable", 503);
        }
      },

      POST: async ({ request }) => {
        try {
          assertSameSiteRequest();
          const token = /^Bearer\\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
          if (!token) return jsonError("Unauthorized", 401);
          const user = await requireUser(token);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          const body = object(await request.json());
          const action = boundedString(body.action, 40);
          const sql = await getSql();

          if (action === "submit") {
            if (!isClaimant(actor)) return jsonError("Creator or Studio account required", 403);
            const titleId = boundedString(body.titleId, 128);
            const relationship = boundedString(body.relationship, 40);
            const scope = object(body.claimedRightsScope);
            if (!titleId || !relationship || !RELATIONSHIPS.has(relationship)) return jsonError("Invalid claim details", 400);
            const title = await sql<{ id: string }>`select id from bridge_titles where id = ${titleId} limit 1`;
            if (!title[0]) return jsonError("Title not found", 404);
            if (actor.accountType === "studio" && !actor.organizationId) return jsonError("Active Studio organization membership required", 403);
            const claimId = randomUUID();
            await sql.transaction(async (tx) => {
              await tx`
                insert into bridge_independent_title_claims
                  (id, title_id, claimant_user_id, claimant_account_type, claimant_organization_id,
                   claimed_relationship, claimed_rights_scope, status, submitted_at, updated_at)
                values (${claimId}::uuid, ${titleId}, ${actor.userId}, ${actor.accountType},
                  ${actor.organizationId ?? null}::uuid, ${relationship}, ${JSON.stringify(scope)}::jsonb,
                  'PENDING', now(), now())
              `;
              await tx`
                insert into bridge_independent_title_claim_events
                  (claim_id, actor_user_id, event_type, event_metadata, created_at)
                values (${claimId}::uuid, ${actor.userId}, 'CLAIM_SUBMITTED',
                  jsonb_build_object('claimantAccountType', ${actor.accountType}), now())
              `;
            });
            return Response.json({ claim: { id: claimId, titleId, status: "PENDING" } }, { status: 201, headers: privateHeaders() });
          }

          if (action === "evidence-intent") {
            if (!isClaimant(actor)) return jsonError("Forbidden", 403);
            const claimId = boundedString(body.claimId, 64);
            const category = boundedString(body.category, 40);
            const fileName = boundedString(body.fileName, 180);
            const contentType = boundedString(body.contentType, 100)?.toLowerCase();
            const byteSize = Number(body.byteSize);
            if (!claimId || !category || !EVIDENCE_CATEGORIES.has(category) || !fileName ||
                !contentType || !EVIDENCE_TYPES.has(contentType) || !Number.isSafeInteger(byteSize) ||
                byteSize <= 0 || byteSize > MAX_EVIDENCE_BYTES) return jsonError("Invalid evidence metadata", 400);
            const owned = await sql<{ id: string; title_id: string }>`
              select id, title_id from bridge_independent_title_claims
              where id = ${claimId}::uuid and claimant_user_id = ${actor.userId}
                and status in ('PENDING','NEEDS_INFORMATION')
              limit 1
            `;
            if (!owned[0]) return jsonError("Claim not found or not accepting evidence", 404);
            const evidenceId = randomUUID();
            const objectKey = `bridge-private/claims/${claimId}/${evidenceId}`;
            const signed = await signUpload({ key: objectKey, contentType, expiresIn: 600 });
            await sql.transaction(async (tx) => {
              await tx`
                insert into bridge_independent_title_claim_evidence
                  (id, claim_id, uploaded_by, category, original_file_name, object_key,
                   content_type, expected_byte_size, verification_status, created_at)
                values (${evidenceId}::uuid, ${claimId}::uuid, ${actor.userId}, ${category},
                  ${fileName}, ${objectKey}, ${contentType}, ${byteSize}, 'UPLOAD_PENDING', now())
              `;
              await tx`
                insert into bridge_independent_title_claim_events
                  (claim_id, actor_user_id, event_type, event_metadata, created_at)
                values (${claimId}::uuid, ${actor.userId}, 'EVIDENCE_UPLOAD_INTENT',
                  jsonb_build_object('evidenceId', ${evidenceId}, 'category', ${category}), now())
              `;
            });
            return Response.json({ evidenceId, upload: { url: signed.url, method: "PUT", headers: { "Content-Type": contentType }, expiresIn: 600 } }, { status: 201, headers: privateHeaders() });
          }

          if (action === "evidence-confirm") {
            if (!isClaimant(actor)) return jsonError("Forbidden", 403);
            const claimId = boundedString(body.claimId, 64);
            const evidenceId = boundedString(body.evidenceId, 64);
            const sha256 = boundedString(body.sha256, 64)?.toLowerCase();
            const byteSize = Number(body.byteSize);
            if (!claimId || !evidenceId || !sha256 || !/^[a-f0-9]{64}$/.test(sha256) ||
                !Number.isSafeInteger(byteSize) || byteSize <= 0 || byteSize > MAX_EVIDENCE_BYTES) return jsonError("Invalid verification details", 400);
            const rows = await sql<{ object_key: string; expected_byte_size: number }>`
              select e.object_key, e.expected_byte_size
              from bridge_independent_title_claim_evidence e
              join bridge_independent_title_claims c on c.id = e.claim_id
              where e.id = ${evidenceId}::uuid and c.id = ${claimId}::uuid
                and c.claimant_user_id = ${actor.userId} and e.uploaded_by = ${actor.userId}
                and e.verification_status = 'UPLOAD_PENDING'
              limit 1
            `;
            if (!rows[0] || Number(rows[0].expected_byte_size) !== byteSize) return jsonError("Evidence upload not found", 404);
            const verified = await verifyObjectSha256(rows[0].object_key, sha256, byteSize);
            await sql.transaction(async (tx) => {
              await tx`
                update bridge_independent_title_claim_evidence
                set sha256 = ${verified.sha256}, verified_byte_size = ${verified.byteSize},
                    verification_status = 'VERIFIED', verified_at = now()
                where id = ${evidenceId}::uuid and verification_status = 'UPLOAD_PENDING'
              `;
              await tx`
                insert into bridge_independent_title_claim_events
                  (claim_id, actor_user_id, event_type, event_metadata, created_at)
                values (${claimId}::uuid, ${actor.userId}, 'EVIDENCE_VERIFIED',
                  jsonb_build_object('evidenceId', ${evidenceId}, 'sha256', ${verified.sha256}), now())
              `;
            });
            return Response.json({ evidenceId, verified: true }, { headers: privateHeaders() });
          }

          if (action === "legal-decision") {
            if (!isLegalReviewer(actor)) return jsonError("Forbidden", 403);
            const claimId = boundedString(body.claimId, 64);
            const decision = boundedString(body.decision, 32);
            const notes = boundedString(body.reviewerNotes, 8000);
            const reason = boundedString(body.reason, 2000);
            if (!claimId || !decision || !["UNDER_REVIEW","NEEDS_INFORMATION","REJECTED","APPROVED"].includes(decision) || !reason) {
              return jsonError("Invalid legal decision", 400);
            }
            const result = await sql.transaction(async (tx) => {
              const current = await tx<{ id: string; status: string }>`
                select id, status from bridge_independent_title_claims
                where id = ${claimId}::uuid for update
              `;
              if (!current[0] || !["PENDING","UNDER_REVIEW","NEEDS_INFORMATION"].includes(current[0].status)) return null;
              await tx`
                update bridge_independent_title_claims
                set status = ${decision}, reviewer_user_id = ${actor.userId},
                    reviewer_notes = ${notes}, decision_reason = ${reason},
                    reviewed_at = now(), updated_at = now()
                where id = ${claimId}::uuid
              `;
              await tx`
                insert into bridge_independent_title_claim_events
                  (claim_id, actor_user_id, event_type, event_metadata, created_at)
                values (${claimId}::uuid, ${actor.userId}, 'LEGAL_DECISION',
                  jsonb_build_object('decision', ${decision}, 'reason', ${reason}), now())
              `;
              return { id: claimId, status: decision };
            });
            if (!result) return jsonError("Claim is not available for decision", 409);
            return Response.json({ claim: result }, { headers: privateHeaders() });
          }

          return jsonError("Unknown action", 400);
        } catch (error) {
          if (error instanceof UnauthorizedError) return jsonError("Unauthorized", 401);
          if (error instanceof CrossSiteRequestError) return jsonError("Forbidden", 403);
          console.error("[bridge-claims] POST failed", { errorType: error instanceof Error ? error.name : "unknown" });
          return jsonError("Claims service unavailable", 503);
        }
      },
    },
  },
});

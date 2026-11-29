import { randomUUID } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { getSql } from "@/lib/db";
import { signUpload, signDownload, verifyObject, verifyObjectSha256 } from "@/lib/bridge/oci-object-storage.server";
import { canSubmitIndependentClaim, canReviewIndependentClaim, CLAIM_RELATIONSHIPS, CLAIM_EVIDENCE_CATEGORIES, CLAIM_EVIDENCE_CONTENT_TYPES, MAX_CLAIM_EVIDENCE_BYTES, MAX_CLAIM_EVIDENCE_FILES, isClaimDecision } from "@/lib/bridge/claims-policy";
import { bridgeEnv } from "@/lib/bridge/env";


function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function boundedString(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
}
function assertTestingPreview() {
  const env = process.env;
  if (env.VERCEL_ENV !== "preview" || env.BRIDGE_DATABASE_TARGET !== "staging") {
    throw new Error("Independent title claims are enabled only on a Testing-bound Preview deployment");
  }
}
function requireEvidenceBucket(): string {
  assertTestingPreview();
  const staging = bridgeEnv.ociStagingBucket();
  const production = bridgeEnv.ociBucket();
  if (!staging || !production || staging === production) {
    throw new Error("A separate OCI_STAGING_BUCKET_NAME is required for private Testing evidence");
  }
  return staging;
}
function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function validatedRightsScope(value: unknown): Record<string, unknown> | null {
  const input = object(value);
  const allowed = new Set(["territories", "languages", "media", "termStart", "termEnd", "exclusivity", "notes"]);
  if (Object.keys(input).some((key) => !allowed.has(key))) return null;
  const output: Record<string, unknown> = {};
  for (const key of ["territories", "languages", "media"] as const) {
    const values = input[key];
    if (values === undefined) continue;
    if (!Array.isArray(values) || values.length > 30 ||
      values.some((item) => typeof item !== "string" || item.trim().length < 1 || item.trim().length > 80)) return null;
    output[key] = values.map((item) => (item as string).trim());
  }
  for (const key of ["termStart", "termEnd"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ||
      Number.isNaN(Date.parse(value + "T00:00:00Z"))) return null;
    output[key] = value;
  }
  if (input.exclusivity !== undefined) {
    if (!["EXCLUSIVE", "NON_EXCLUSIVE", "UNSPECIFIED"].includes(String(input.exclusivity))) return null;
    output.exclusivity = input.exclusivity;
  }
  if (input.notes !== undefined) {
    if (typeof input.notes !== "string" || input.notes.trim().length > 1000) return null;
    output.notes = input.notes.trim();
  }
  if (JSON.stringify(output).length > 8000) return null;
  return output;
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
          const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
          if (!token) return jsonError("Unauthorized", 401);
          const user = await requireUser(token);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          assertTestingPreview();
          const url = new URL(request.url);
          const claimId = url.searchParams.get("claimId");
          const evidenceId = url.searchParams.get("evidenceId");
          if (claimId && !isUuid(claimId)) return jsonError("Invalid claim ID", 400);
          if (evidenceId && !isUuid(evidenceId)) return jsonError("Invalid evidence ID", 400);
          const sql = await getSql();

          if (evidenceId) {
            if (!canReviewIndependentClaim(actor)) return jsonError("Not found", 404);
            const bucket = requireEvidenceBucket();
            const rows = await sql<{ object_key: string; storage_bucket: string }>`
              select e.object_key,e.storage_bucket from bridge_independent_title_claim_evidence e
              where e.id = ${evidenceId}::uuid and e.verification_status = 'VERIFIED' limit 1
            `;
            if (!rows[0] || rows[0].storage_bucket !== bucket) return jsonError("Evidence not found", 404);
            const signed = await signDownload({ key: rows[0].object_key, expiresIn: 120, bucket });
            return Response.json({ url: signed.url, expiresIn: 120 }, { headers: privateHeaders() });
          }

          if (canReviewIndependentClaim(actor) && url.searchParams.get("reviewQueue") === "true") {
            const rows = await sql`
              select c.id, c.title_id, c.claimant_user_id,
                c.claimant_account_type, c.claimed_relationship, c.claimed_rights_scope,
                c.status, c.submitted_at, c.updated_at
              from bridge_independent_title_claims c
              where c.status in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION')
              order by c.submitted_at asc
              limit 100
            `;
            return Response.json({ claims: rows }, { headers: privateHeaders() });
          }

          if (claimId && canReviewIndependentClaim(actor)) {
            const claims = await sql`
              select id, title_id, claimant_user_id, claimant_account_type,
                claimant_organization_id, claimed_relationship, claimed_rights_scope,
                status, reviewer_user_id, reviewer_notes, decision_reason,
                submitted_at, reviewed_at, updated_at
              from bridge_independent_title_claims
              where id = ${claimId}::uuid
              limit 1
            `;
            if (!claims[0]) return jsonError("Claim not found", 404);
            const reviews = await sql`
              select reviewer_user_id,decision,reviewer_notes,decision_reason,created_at
              from bridge_independent_title_claim_reviews where claim_id = ${claimId}::uuid order by created_at asc
            `;
            const evidence = await sql`
              select id, category, original_file_name, content_type, expected_byte_size,
                verification_status, sha256, created_at, verified_at
              from bridge_independent_title_claim_evidence
              where claim_id = ${claimId}::uuid
              order by created_at asc
            `;
            return Response.json({ claim: claims[0], evidence, reviews }, { headers: privateHeaders() });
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

          if (!canSubmitIndependentClaim(actor)) return jsonError("Forbidden", 403);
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
          const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
          if (!token) return jsonError("Unauthorized", 401);
          const user = await requireUser(token);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          assertTestingPreview();
          const body = object(await request.json());
          const action = boundedString(body.action, 40);
          const sql = await getSql();

          if (action === "submit") {
            if (!canSubmitIndependentClaim(actor)) return jsonError("Creator or Studio account required", 403);
            const titleId = boundedString(body.titleId, 128);
            const relationship = boundedString(body.relationship, 40);
            const scope = validatedRightsScope(body.claimedRightsScope);
            if (!titleId || !relationship || !scope || !(CLAIM_RELATIONSHIPS as readonly string[]).includes(relationship)) return jsonError("Invalid claim details", 400);
            const title = await sql<{ id: string; owner_user_id: string }>`
              select id, owner_user_id from bridge_titles
              where id = ${titleId} and record_classification = 'TEST'
              limit 1
            `;
            if (!title[0]) return jsonError("Testing title not found", 404);
            if (title[0].owner_user_id === actor.userId) return jsonError("A current title owner cannot submit an independent ownership claim", 409);
            if (actor.accountType === "studio" && !actor.organizationId) return jsonError("Active Studio organization membership required", 403);
            const claimId = randomUUID();
            const submitted = await sql.transaction(async (tx) => {
              if (actor.accountType === "studio") {
                const memberships = await tx<{ organization_id: string }>`
                  select m.organization_id
                  from bridge_profiles bp
                  join bridge_organization_memberships m
                    on m.organization_id = bp.organization_id
                   and m.user_id = bp.user_id
                   and m.status = 'active'
                  join bridge_organizations o
                    on o.id = m.organization_id
                   and o.status = 'active'
                  where bp.user_id = ${actor.userId}
                    and bp.account_type = 'studio'
                    and bp.organization_id = ${actor.organizationId}::uuid
                  limit 1
                  for share
                `;
                if (!memberships[0]) return false;
              }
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
              return true;
            });
            if (!submitted) return jsonError("Active Studio organization membership required", 403);
            return Response.json({ claim: { id: claimId, titleId, status: "PENDING" } }, { status: 201, headers: privateHeaders() });
          }

          if (action === "evidence-intent") {
            if (!canSubmitIndependentClaim(actor)) return jsonError("Forbidden", 403);
            const claimId = boundedString(body.claimId, 64);
            const category = boundedString(body.category, 40);
            const fileName = boundedString(body.fileName, 180);
            const contentType = boundedString(body.contentType, 100)?.toLowerCase();
            const byteSize = Number(body.byteSize);
            if (!claimId || !isUuid(claimId) || !category || !(CLAIM_EVIDENCE_CATEGORIES as readonly string[]).includes(category) || !fileName ||
                !contentType || !CLAIM_EVIDENCE_CONTENT_TYPES.has(contentType) || !Number.isSafeInteger(byteSize) ||
                byteSize <= 0 || byteSize > MAX_CLAIM_EVIDENCE_BYTES) return jsonError("Invalid evidence metadata", 400);
            const owned = await sql<{ id: string; title_id: string }>`
              select id, title_id from bridge_independent_title_claims
              where id = ${claimId}::uuid and claimant_user_id = ${actor.userId}
                and status in ('PENDING','NEEDS_INFORMATION')
              limit 1
            `;
            if (!owned[0]) return jsonError("Claim not found or not accepting evidence", 404);
            const bucket = requireEvidenceBucket();
            const evidenceId = randomUUID();
            const objectKey = `bridge-private/claims/${claimId}/${evidenceId}`;
            const signed = await signUpload({ key: objectKey, contentType, expiresIn: 600, bucket });
            const intentCreated = await sql.transaction(async (tx) => {
              const eligible = await tx<{ id: string }>`
                select id from bridge_independent_title_claims
                where id = ${claimId}::uuid and claimant_user_id = ${actor.userId}
                  and status in ('PENDING','NEEDS_INFORMATION')
                for update
              `;
              if (!eligible[0]) return false;
              const count = await tx<{ count: number }>`
                select count(*)::int as count from bridge_independent_title_claim_evidence
                where claim_id = ${claimId}::uuid
              `;
              if ((count[0]?.count ?? 0) >= MAX_CLAIM_EVIDENCE_FILES) return false;
              await tx`
                insert into bridge_independent_title_claim_evidence
                  (id, claim_id, uploaded_by, category, original_file_name, object_key, storage_bucket,
                   content_type, expected_byte_size, verification_status, created_at)
                values (${evidenceId}::uuid, ${claimId}::uuid, ${actor.userId}, ${category},
                  ${fileName}, ${objectKey}, ${bucket}, ${contentType}, ${byteSize}, 'UPLOAD_PENDING', now())
              `;
              await tx`
                insert into bridge_independent_title_claim_events
                  (claim_id, actor_user_id, event_type, event_metadata, created_at)
                values (${claimId}::uuid, ${actor.userId}, 'EVIDENCE_UPLOAD_INTENT',
                  jsonb_build_object('evidenceId', ${evidenceId}, 'category', ${category}), now())
              `;
              return true;
            });
            if (!intentCreated) return jsonError("Claim is no longer accepting evidence", 409);
            return Response.json({ evidenceId, upload: { url: signed.url, method: "PUT", headers: { "Content-Type": contentType }, expiresIn: 600 } }, { status: 201, headers: privateHeaders() });
          }

          if (action === "evidence-confirm") {
            if (!canSubmitIndependentClaim(actor)) return jsonError("Forbidden", 403);
            const claimId = boundedString(body.claimId, 64);
            const evidenceId = boundedString(body.evidenceId, 64);
            const sha256 = boundedString(body.sha256, 64)?.toLowerCase();
            const byteSize = Number(body.byteSize);
            if (!claimId || !evidenceId || !isUuid(claimId) || !isUuid(evidenceId) ||
                !sha256 || !/^[a-f0-9]{64}$/.test(sha256) ||
                !Number.isSafeInteger(byteSize) || byteSize <= 0 || byteSize > MAX_CLAIM_EVIDENCE_BYTES) return jsonError("Invalid verification details", 400);
            const bucket = requireEvidenceBucket();
            const rows = await sql<{ object_key: string; storage_bucket: string; expected_byte_size: number; content_type: string }>`
              select e.object_key,e.storage_bucket,e.expected_byte_size,e.content_type
              from bridge_independent_title_claim_evidence e
              join bridge_independent_title_claims c on c.id = e.claim_id
              where e.id = ${evidenceId}::uuid and c.id = ${claimId}::uuid
                and c.claimant_user_id = ${actor.userId} and e.uploaded_by = ${actor.userId}
                and c.status in ('PENDING','NEEDS_INFORMATION')
                and e.verification_status = 'UPLOAD_PENDING'
              limit 1
            `;
            if (!rows[0] || Number(rows[0].expected_byte_size) !== byteSize) return jsonError("Evidence upload not found", 404);
            if (rows[0].storage_bucket !== bucket) return jsonError("Evidence is not in the configured Testing bucket", 409);
            const objectMetadata = await verifyObject(rows[0].object_key, rows[0].content_type, bucket);
            if (objectMetadata.byteSize !== byteSize || !objectMetadata.etag) return jsonError("Uploaded evidence size or validator does not match", 400);
            await verifyObjectSha256(rows[0].object_key, sha256, byteSize, bucket);
            const sealedKey = `${rows[0].object_key}.verified/${evidenceId}`;
            const { sealVerifiedObject, deleteObject } = await import("@/lib/bridge/oci-object-storage.server");
            const sealed = await sealVerifiedObject(rows[0].object_key, sealedKey, objectMetadata.etag, undefined, bucket, bucket);
            if (sealed.byteSize !== byteSize) return jsonError("Sealed evidence size does not match", 409);
            const verified = await verifyObjectSha256(sealedKey, sha256, byteSize, bucket);
            const confirmed = await sql.transaction(async (tx) => {
              const eligible = await tx<{ id: string }>`
                select id from bridge_independent_title_claims
                where id = ${claimId}::uuid and claimant_user_id = ${actor.userId}
                  and status in ('PENDING','NEEDS_INFORMATION')
                for update
              `;
              if (!eligible[0]) return false;
              const updated = await tx<{ id: string }>`
                update bridge_independent_title_claim_evidence
                set object_key = ${sealedKey}, sha256 = ${verified.sha256}, verified_byte_size = ${verified.byteSize},
                    verification_status = 'VERIFIED', verified_at = now()
                where id = ${evidenceId}::uuid and claim_id = ${claimId}::uuid
                  and uploaded_by = ${actor.userId} and verification_status = 'UPLOAD_PENDING'
                returning id
              `;
              if (!updated[0]) return false;
              await tx`
                insert into bridge_independent_title_claim_events
                  (claim_id, actor_user_id, event_type, event_metadata, created_at)
                values (${claimId}::uuid, ${actor.userId}, 'EVIDENCE_VERIFIED',
                  jsonb_build_object('evidenceId', ${evidenceId}, 'sha256', ${verified.sha256}), now())
              `;
              return true;
            });
            if (!confirmed) {
              await deleteObject(sealedKey, bucket).catch(() => undefined);
              return jsonError("Claim is no longer accepting evidence", 409);
            }
            await deleteObject(rows[0].object_key, bucket).catch(() => undefined);
            return Response.json({ evidenceId, verified: true, sha256: verified.sha256, byteSize: verified.byteSize }, { headers: privateHeaders() });
          }

          if (action === "legal-decision") {
            if (!canReviewIndependentClaim(actor)) return jsonError("Forbidden", 403);
            const claimId = boundedString(body.claimId, 64);
            const decision = boundedString(body.decision, 32);
            const notes = boundedString(body.reviewerNotes, 8000);
            const reason = boundedString(body.reason, 2000);
            if (!claimId || !isUuid(claimId) || !decision || !isClaimDecision(decision) || !reason) {
              return jsonError("Invalid legal decision", 400);
            }
            const result = await sql.transaction(async (tx) => {
              const current = await tx<{ id: string; status: string }>`
                select id, status from bridge_independent_title_claims
                where id = ${claimId}::uuid for update
              `;
              if (!current[0] || !["PENDING","UNDER_REVIEW","NEEDS_INFORMATION"].includes(current[0].status)) return null;
              if (decision === "APPROVED") {
                const evidenceBucket = requireEvidenceBucket();
                const evidenceRows = await tx<{
                  object_key: string; storage_bucket: string; sha256: string | null;
                  expected_byte_size: number; verified_byte_size: number | null; verification_status: string;
                }>`
                  select object_key,storage_bucket,sha256,expected_byte_size,verified_byte_size,verification_status
                  from bridge_independent_title_claim_evidence
                  where claim_id = ${claimId}::uuid
                  order by created_at asc
                  for share
                `;
                if (evidenceRows.length === 0) return null;
                for (const evidence of evidenceRows) {
                  if (evidence.verification_status !== "VERIFIED" || !evidence.sha256 ||
                      evidence.storage_bucket !== evidenceBucket ||
                      Number(evidence.verified_byte_size) !== Number(evidence.expected_byte_size)) return null;
                  await verifyObjectSha256(
                    evidence.object_key,
                    evidence.sha256,
                    Number(evidence.expected_byte_size),
                    evidenceBucket,
                  );
                }
              }
              await tx`
                insert into bridge_independent_title_claim_reviews
                  (claim_id,reviewer_user_id,decision,reviewer_notes,decision_reason,created_at)
                values (${claimId}::uuid,${actor.userId},${decision},${notes},${reason},now())
              `;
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
            return Response.json({ claim: result, ownerChanged: false, rightsGrantCreated: false }, { headers: privateHeaders() });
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

import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { bridgeEnv } from "./env";
import { canReviewOwnershipClaim, canSubmitOwnershipClaim } from "./ownership-claims-policy";

const titleIdSchema = z.string().trim().min(8).max(128);
const claimStatement = z.string().trim().min(20).max(4000);
const docTypes = [
  "FINISHED_FILM_AGREEMENT",
  "DISTRIBUTION_AGREEMENT",
  "OWNERSHIP_CHAIN_OF_TITLE",
  "MUSIC_RIGHTS",
  "OTHER",
] as const;
const allowedMime = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

function assertOwnershipTestingEnvironment(): void {
  const env = typeof process === "undefined" ? {} : process.env;
  if (env.VERCEL_ENV !== "preview" || env.BRIDGE_DATABASE_TARGET !== "staging") {
    throw new Error("Ownership claims are enabled only on a Testing-bound Preview deployment");
  }
}

function requireOwnershipEvidenceBucket(): string {
  assertOwnershipTestingEnvironment();
  const bucket = bridgeEnv.ociStagingBucket();
  const productionBucket = bridgeEnv.ociBucket();
  if (!bucket || !productionBucket || bucket === productionBucket) {
    throw new Error("A separate OCI_STAGING_BUCKET_NAME is required; Production storage cannot be used for Testing ownership evidence");
  }
  return bucket;
}

type ClaimRow = {
  id: string;
  title_id: string;
  owner_user_id: string;
  details: Record<string, unknown>;
  submission_status: string;
  submitted_at: string | Date | null;
  created_at: string | Date;
};

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

async function requireClaimant(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canSubmitOwnershipClaim(actor)) throw new Error("Verified Creator account required");
  return actor;
}

async function requireLegalReviewer(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canReviewOwnershipClaim(actor)) throw new Error("Legal Reviewer access required");
  return actor;
}

async function appendClaimAudit(
  tx: Sql,
  input: {
    submissionId: string;
    titleId: string;
    actorUserId: string;
    action: string;
    fromState?: string | null;
    toState?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  },
) {
  await tx`
    insert into bridge_ownership_claim_audit (
      submission_id,title_id,actor_user_id,action,from_state,to_state,reason,metadata
    ) values (
      ${input.submissionId},${input.titleId},${input.actorUserId},${input.action},
      ${input.fromState ?? null},${input.toState ?? null},${input.reason ?? null},
      ${JSON.stringify(input.metadata ?? {})}::jsonb
    )
  `;
  await writeAudit({
    actorUserId: input.actorUserId,
    action: `ownership_claim.${input.action.toLowerCase()}`,
    entityType: "bridge_title_owner_submission",
    entityId: input.submissionId,
    metadata: { titleId: input.titleId, ...(input.metadata ?? {}) },
  }, tx);
}

/**
 * Submit an ownership claim against an existing title.
 * The claimant relationship is recorded, but bridge_titles.owner_* and rights
 * grants are intentionally untouched until a separate, authorized transfer.
 */
export const submitOwnershipClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: titleIdSchema,
    claimedCapacity: z.enum(["RIGHTS_OWNER", "PRODUCER", "AUTHORIZED_REPRESENTATIVE", "HEIR_OR_SUCCESSOR"]),
    statement: claimStatement,
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireClaimant(context.userId);
    assertOwnershipTestingEnvironment();
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found or not eligible for a claim");
    if (title.ownerUserId === actor.userId) {
      throw new Error("This title is already associated with your Creator account");
    }

    const sql = await getSql();
    const submissionId = randomBytes(16).toString("hex");
    await sql.transaction(async (tx) => {
      const existing = await tx<{ id: string; owner_user_id: string; submission_status: string }>`
        select id,owner_user_id,submission_status
        from bridge_title_owner_submissions
        where title_id = ${data.titleId}
        for update
      `;
      if (existing[0]) {
        throw new Error("An ownership submission already exists for this title. Internal review is required before another claim can be accepted.");
      }
      await tx`
        insert into bridge_title_owner_submissions (
          id,title_id,owner_user_id,owner_organization_id,details,submission_status,
          submitted_at,submitted_by,updated_by
        ) values (
          ${submissionId},${data.titleId},${actor.userId},null,
          ${JSON.stringify({
            claimType: "OWNERSHIP",
            claimedCapacity: data.claimedCapacity,
            claimantDisplayName: actor.displayName,
            claimantEmail: actor.email,
            claimantStatement: data.statement,
            ownerFieldsChanged: false,
            legalDecisionRequired: true,
          })}::jsonb,
          'SUBMITTED',now(),${actor.userId},${actor.userId}
        )
      `;
      await tx`
        insert into bridge_owner_submission_events (
          title_id,submission_kind,action,from_status,to_status,actor_user_id,reason
        ) values (
          ${data.titleId},'finished_film','SUBMITTED',null,'SUBMITTED',${actor.userId},
          'Ownership claim submitted; no owner transfer or rights grant created'
        )
      `;
      await appendClaimAudit(tx, {
        submissionId,
        titleId: data.titleId,
        actorUserId: actor.userId,
        action: "CLAIM_SUBMITTED",
        toState: "SUBMITTED",
        metadata: { claimedCapacity: data.claimedCapacity },
      });
    });
    return { submissionId, titleId: data.titleId, status: "SUBMITTED" as const, ownerChanged: false as const };
  });

/** Claimant-only status summary; internal legal notes and evidence are never queried here. */
export const listMyOwnershipClaims = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireClaimant(context.userId);
    assertOwnershipTestingEnvironment();
    const sql = await getSql();
    const rows = await sql<ClaimRow & { title_name: string; latest_decision: string | null }>`
      select s.id,s.title_id,s.owner_user_id,s.details,s.submission_status,s.submitted_at,s.created_at,
        t.name as title_name,
        (select r.decision from bridge_ownership_claim_reviews r
          where r.submission_id=s.id order by r.created_at desc limit 1) as latest_decision
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id=s.title_id
      where s.owner_user_id=${actor.userId}
        and s.details->>'claimType'='OWNERSHIP'
      order by s.created_at desc limit 100
    `;
    return {
      claims: rows.map((row) => ({
        submissionId: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        status: row.submission_status,
        reviewStatus: row.latest_decision ?? "PENDING",
        submittedAt: iso(row.submitted_at),
        createdAt: iso(row.created_at),
      })),
    };
  });

/** Create a short-lived OCI write PAR for one private ownership document. */
export const requestOwnershipDocumentUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: titleIdSchema,
    documentType: z.enum(docTypes),
    filename: z.string().trim().min(1).max(120),
    contentType: z.string().trim().min(3).max(120),
    byteSize: z.number().int().positive().max(MAX_DOCUMENT_BYTES),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireClaimant(context.userId);
    const storageBucket = requireOwnershipEvidenceBucket();
    if (!allowedMime.has(data.contentType.toLowerCase())) throw new Error("Only PDF, JPEG or PNG evidence files are accepted");
    const sql = await getSql();
    const claims = await sql<{ id: string; latest_decision: string | null }>`
      select s.id,
        (select r.decision from bridge_ownership_claim_reviews r
          where r.submission_id=s.id order by r.created_at desc limit 1) as latest_decision
      from bridge_title_owner_submissions s
      where s.title_id=${data.titleId} and s.owner_user_id=${actor.userId}
        and s.details->>'claimType'='OWNERSHIP' and s.submission_status='SUBMITTED'
      limit 1
    `;
    if (!claims[0]) throw new Error("Active ownership claim not found");
    if (claims[0].latest_decision === "APPROVED" || claims[0].latest_decision === "REJECTED") {
      throw new Error("This ownership claim has a final Legal decision; further uploads are closed");
    }
    const documentId = randomBytes(16).toString("hex");
    const safeName = data.filename.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "evidence";
    const storageKey = `bridge-private/ownership-claims/${actor.userId}/${data.titleId}/${documentId}/${safeName}`;
    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key: storageKey, contentType: data.contentType, expiresIn: 600, bucket: storageBucket });
    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_creator_documents (
          id,owner_user_id,owner_account_type,owner_organization_id,document_type,
          file_name,content_type,storage_key,storage_bucket,status,created_by
        ) values (
          ${documentId},${actor.userId},'independent_creator',null,${data.documentType},
          ${safeName},${data.contentType},${storageKey},${storageBucket},'PENDING_UPLOAD',${actor.userId}
        )
      `;
      await tx`
        insert into bridge_title_document_links (id,title_id,document_id,evidence_type,linked_by)
        values (${randomBytes(16).toString("hex")},${data.titleId},${documentId},${data.documentType},${actor.userId})
      `;
      await appendClaimAudit(tx, {
        submissionId: claims[0].id,
        titleId: data.titleId,
        actorUserId: actor.userId,
        action: "DOCUMENT_UPLOAD_REQUESTED",
        toState: "PENDING_UPLOAD",
        metadata: { documentId, documentType: data.documentType },
      });
    });
    return { documentId, uploadUrl: signed.url, method: signed.method, expiresInSeconds: 600 };
  });

/**
 * Verify uploaded bytes against the claimant-supplied digest, then copy to a
 * separate immutable object key and re-hash that sealed copy. This proves byte
 * integrity only; it does not establish that the document is genuine or signed.
 */
export const confirmOwnershipDocumentUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    documentId: z.string().min(8).max(128),
    expectedByteSize: z.number().int().positive().max(MAX_DOCUMENT_BYTES),
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireClaimant(context.userId);
    const expectedBucket = requireOwnershipEvidenceBucket();
    const sql = await getSql();
    const docs = await sql<{
      id: string; storage_key: string; storage_bucket: string; content_type: string; byte_size: number | null;
      title_id: string; submission_id: string; latest_decision: string | null;
    }>`
      select d.id,d.storage_key,d.storage_bucket,d.content_type,d.byte_size,l.title_id,s.id as submission_id,
        (select r.decision from bridge_ownership_claim_reviews r
          where r.submission_id=s.id order by r.created_at desc limit 1) as latest_decision
      from bridge_creator_documents d
      join bridge_title_document_links l on l.document_id=d.id
      join bridge_title_owner_submissions s on s.title_id=l.title_id
      where d.id=${data.documentId} and d.owner_user_id=${actor.userId}
        and s.owner_user_id=${actor.userId} and s.details->>'claimType'='OWNERSHIP'
      limit 1
    `;
    const doc = docs[0];
    if (!doc) throw new Error("Document not found");
    if (doc.storage_bucket !== expectedBucket) throw new Error("Evidence document is not stored in the configured Testing bucket");
    if (doc.latest_decision === "APPROVED" || doc.latest_decision === "REJECTED") {
      throw new Error("This ownership claim has a final Legal decision; document changes are closed");
    }
    if (doc.byte_size && doc.byte_size > 0) return { documentId: doc.id, verified: true as const };
    if (data.expectedByteSize <= 0) throw new Error("Document is empty");
    const { verifyObject, verifyObjectSha256, sealVerifiedObject, deleteObject } =
      await import("./oci-object-storage.server");
    const source = await verifyObject(doc.storage_key, doc.content_type, doc.storage_bucket);
    if (source.byteSize !== data.expectedByteSize || !source.etag) {
      throw new Error("Uploaded document size or object validator does not match");
    }
    await verifyObjectSha256(doc.storage_key, data.expectedSha256, data.expectedByteSize, doc.storage_bucket);
    const sealedKey = `${doc.storage_key}.verified/${doc.id}`;
    const sealed = await sealVerifiedObject(doc.storage_key, sealedKey, source.etag, undefined, doc.storage_bucket, doc.storage_bucket);
    if (sealed.byteSize !== data.expectedByteSize) throw new Error("Sealed document size mismatch");
    const verified = await verifyObjectSha256(sealedKey, data.expectedSha256, data.expectedByteSize, doc.storage_bucket);
    await sql.transaction(async (tx) => {
      const changed = await tx<{ id: string }>`
        update bridge_creator_documents
        set storage_key=${sealedKey},byte_size=${verified.byteSize},
            checksum_sha256=${verified.sha256},status='VERIFIED',
            verified_at=now(),updated_at=now()
        where id=${doc.id} and owner_user_id=${actor.userId}
          and status='PENDING_UPLOAD' and byte_size is null
        returning id
      `;
      if (!changed[0]) throw new Error("Document state changed; refresh and retry");
      await appendClaimAudit(tx, {
        submissionId: doc.submission_id,
        titleId: doc.title_id,
        actorUserId: actor.userId,
        action: "DOCUMENT_CHECKSUM_VERIFIED",
        fromState: "PENDING_UPLOAD",
        toState: "VERIFIED",
        metadata: { documentId: doc.id, sha256: verified.sha256, byteSize: verified.byteSize },
      });
    });
    await deleteObject(doc.storage_key, doc.storage_bucket).catch(() => undefined);
    return { documentId: doc.id, verified: true as const, sha256: verified.sha256, byteSize: verified.byteSize };
  });

/** Internal legal queue. Claimant and Studio roles cannot call this endpoint. */
export const listOwnershipClaimsForLegal = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireLegalReviewer(context.userId);
    assertOwnershipTestingEnvironment();
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; claimant_name: string;
      claimant_email: string; claimed_capacity: string; submission_status: string;
      review_status: string | null; submitted_at: string | Date | null; verified_documents: number;
      total_documents: number;
    }>`
      select s.id,s.title_id,t.name as title_name,
        coalesce(s.details->>'claimantDisplayName','') as claimant_name,
        coalesce(s.details->>'claimantEmail','') as claimant_email,
        coalesce(s.details->>'claimedCapacity','') as claimed_capacity,
        s.submission_status,s.submitted_at,
        (select r.decision from bridge_ownership_claim_reviews r
          where r.submission_id=s.id order by r.created_at desc limit 1) as review_status,
        (select count(*)::int from bridge_title_document_links l
          join bridge_creator_documents d on d.id=l.document_id
          where l.title_id=s.title_id and d.owner_user_id=s.owner_user_id and d.status='VERIFIED') as verified_documents,
        (select count(*)::int from bridge_title_document_links l
          join bridge_creator_documents d on d.id=l.document_id
          where l.title_id=s.title_id and d.owner_user_id=s.owner_user_id) as total_documents
      from bridge_title_owner_submissions s
      join bridge_titles t on t.id=s.title_id
      where s.details->>'claimType'='OWNERSHIP'
      order by s.submitted_at desc nulls last limit 200
    `;
    return { claims: rows.map((r) => ({
      submissionId: r.id, titleId: r.title_id, titleName: r.title_name,
      claimantName: r.claimant_name, claimantEmail: r.claimant_email,
      claimedCapacity: r.claimed_capacity, submissionStatus: r.submission_status,
      reviewStatus: r.review_status ?? "PENDING", submittedAt: iso(r.submitted_at),
      verifiedDocuments: Number(r.verified_documents), totalDocuments: Number(r.total_documents),
    })) };
  });

/** Reviewer-only evidence packet. It never returns raw storage keys. */
export const getOwnershipClaimForLegal = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().min(8).max(128) }))
  .handler(async ({ context, data }) => {
    await requireLegalReviewer(context.userId);
    assertOwnershipTestingEnvironment();
    const sql = await getSql();
    const claims = await sql<{
      id: string; title_id: string; owner_user_id: string; details: Record<string, unknown>;
      submission_status: string; title_name: string;
    }>`
      select s.id,s.title_id,s.owner_user_id,s.details,s.submission_status,t.name as title_name
      from bridge_title_owner_submissions s join bridge_titles t on t.id=s.title_id
      where s.id=${data.submissionId} and s.details->>'claimType'='OWNERSHIP'
      limit 1
    `;
    const claim = claims[0];
    if (!claim) throw new Error("Claim not found");
    const docs = await sql<{
      id: string; document_type: string; file_name: string; content_type: string;
      byte_size: number | null; checksum_sha256: string | null; status: string; created_at: string | Date;
    }>`
      select d.id,d.document_type,d.file_name,d.content_type,d.byte_size,d.checksum_sha256,d.status,d.created_at
      from bridge_title_document_links l join bridge_creator_documents d on d.id=l.document_id
      where l.title_id=${claim.title_id} and d.owner_user_id=${claim.owner_user_id}
      order by d.created_at
    `;
    const latest = await sql<{ decision: string; note: string; created_at: string | Date }>`
      select decision,note,created_at from bridge_ownership_claim_reviews
      where submission_id=${claim.id} order by created_at desc limit 1
    `;
    return {
      claim: {
        submissionId: claim.id, titleId: claim.title_id, titleName: claim.title_name,
        claimantUserId: claim.owner_user_id, details: claim.details,
        submissionStatus: claim.submission_status,
      },
      documents: docs.map((d) => ({
        id: d.id, type: d.document_type, fileName: d.file_name, contentType: d.content_type,
        byteSize: d.byte_size, checksumSha256: d.checksum_sha256, integrityStatus: d.status,
        createdAt: iso(d.created_at),
      })),
      latestLegalReview: latest[0] ? {
        decision: latest[0].decision, note: latest[0].note, createdAt: iso(latest[0].created_at),
      } : null,
    };
  });

/** Return a short-lived read PAR only after checking the caller's Legal role. */
export const requestOwnershipEvidenceReviewDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().min(8), documentId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    await requireLegalReviewer(context.userId);
    const expectedBucket = requireOwnershipEvidenceBucket();
    const sql = await getSql();
    const rows = await sql<{ storage_key: string; storage_bucket: string; status: string }>`
      select d.storage_key,d.storage_bucket,d.status
      from bridge_creator_documents d
      join bridge_title_document_links l on l.document_id=d.id
      join bridge_title_owner_submissions s on s.title_id=l.title_id
      where s.id=${data.submissionId} and s.details->>'claimType'='OWNERSHIP'
        and d.id=${data.documentId} and d.status='VERIFIED'
      limit 1
    `;
    if (!rows[0] || rows[0].storage_bucket !== expectedBucket) throw new Error("Verified Testing evidence document not found");
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: rows[0].storage_key, expiresIn: 300, bucket: rows[0].storage_bucket });
    return { url: signed.url, expiresInSeconds: 300 };
  });

/** Legal decision is append-only and never transfers title ownership or creates a rights grant. */
export const reviewOwnershipClaim = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    submissionId: z.string().min(8).max(128),
    decision: z.enum(["APPROVED", "ACTION_REQUIRED", "REJECTED"]),
    note: z.string().trim().min(3).max(4000),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireLegalReviewer(context.userId);
    assertOwnershipTestingEnvironment();
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const claims = await tx<{ id: string; title_id: string; owner_user_id: string; submission_status: string; latest_decision: string | null }>`
        select s.id,s.title_id,s.owner_user_id,s.submission_status,
          (select r.decision from bridge_ownership_claim_reviews r
            where r.submission_id=s.id order by r.created_at desc limit 1) as latest_decision
        from bridge_title_owner_submissions s
        where s.id=${data.submissionId} and s.details->>'claimType'='OWNERSHIP'
        for update
      `;
      const claim = claims[0];
      if (!claim) throw new Error("Claim not found");
      if (claim.submission_status !== "SUBMITTED") throw new Error("Claim is not open for legal review");
      if (claim.latest_decision === "APPROVED" || claim.latest_decision === "REJECTED") {
        throw new Error("A final Legal decision already exists for this claim");
      }
      if (data.decision === "APPROVED") {
        const docs = await tx<{ total: number; verified: number }>`
          select count(*)::int as total,
            count(*) filter (where d.status='VERIFIED' and d.checksum_sha256 is not null)::int as verified
          from bridge_title_document_links l
          join bridge_creator_documents d on d.id=l.document_id
          where l.title_id=${claim.title_id} and d.owner_user_id=${claim.owner_user_id}
        `;
        if (!docs[0] || Number(docs[0].total) === 0 || Number(docs[0].total) !== Number(docs[0].verified)) {
          throw new Error("Legal approval requires at least one integrity-verified ownership document and no pending or rejected documents");
        }
      }
      await tx`
        insert into bridge_ownership_claim_reviews (submission_id,title_id,reviewer_user_id,decision,note)
        values (${claim.id},${claim.title_id},${actor.userId},${data.decision},${data.note})
      `;
      await appendClaimAudit(tx, {
        submissionId: claim.id,
        titleId: claim.title_id,
        actorUserId: actor.userId,
        action: data.decision === "APPROVED" ? "LEGAL_APPROVED" :
          data.decision === "ACTION_REQUIRED" ? "LEGAL_ACTION_REQUIRED" : "LEGAL_REJECTED",
        fromState: "PENDING",
        toState: data.decision,
        reason: data.note,
      });
      return { submissionId: claim.id, titleId: claim.title_id, decision: data.decision };
    });
    return { ...result, ownerChanged: false as const, rightsGrantCreated: false as const };
  });

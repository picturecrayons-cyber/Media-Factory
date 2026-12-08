import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canReadTitle, canReadLegalReviewData, canSubmitLegalEvidenceDecision } from "./rbac";
import { writeAudit } from "./audit";
import { extractPdfText } from "./pdf-text-extraction.server";
import { assertActiveTitleLegalReviewerAssignment, assertNoTitleLegalReviewerConflict } from "./legal-review-assignments";

const reviewInput = z.object({
  titleId: z.string().min(8),
  productionAssetId: z.string().uuid().optional(),
  creatorDocumentId: z.string().min(8).optional(),
}).refine(
  (value) => Boolean(value.productionAssetId) !== Boolean(value.creatorDocumentId),
  "Provide exactly one linked document reference",
);

type ReviewableDocument = {
  document_id: string;
  file_name: string;
  file_size: number | string;
  content_type: string | null;
  source_key: string;
  source_byte_size: number | string | null;
  source_content_type: string | null;
  storage_business_state: string | null;
  restore_state: string | null;
  evidence_type: string | null;
  source_kind: "production_asset" | "creator_document";
};

async function requireLegalReviewer(userId: string, titleId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canReadLegalReviewData(actor)) {
    throw new Error("Legal evidence access is restricted to authorized internal reviewers");
  }
  const title = await loadTitle(titleId);
  if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
  const sql = await getSql();
  await assertNoTitleLegalReviewerConflict(sql, actor, title);
  if (actor.internalRole === "legal_reviewer") {
    await assertActiveTitleLegalReviewerAssignment(sql, actor.userId, title.id);
  }
  return { actor, title };
}

/**
 * Lists existing verified title-linked creator documents for authorized Legal
 * reviewers. It exposes metadata only; object keys and storage credentials stay
 * server-side.
 */
export const listLinkedLegalDocuments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const { title } = await requireLegalReviewer(context.userId, data.titleId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      source_kind: "creator_document" | "production_asset";
      file_name: string;
      document_type: string;
      content_type: string | null;
      byte_size: number | string | null;
      evidence_type: string | null;
      status: string;
      verified_at: string | null;
      storage_state: string;
    }>`
      select
        d.id,
        'creator_document'::text as source_kind,
        d.file_name,
        d.document_type,
        d.content_type,
        d.byte_size,
        l.evidence_type,
        d.status::text as status,
        d.verified_at,
        case
          when d.revoked_at is not null then 'REVOKED'
          when d.status = 'VERIFIED' and d.verified_at is not null then 'VERIFIED'
          else 'NOT_VERIFIED'
        end as storage_state
      from bridge_title_document_links l
      join bridge_creator_documents d on d.id = l.document_id
      where l.title_id = ${title.id}

      union all

      select
        pa.id,
        'production_asset'::text as source_kind,
        pa.file_name,
        pa.category::text as document_type,
        coalesce(pa.content_type, source.content_type) as content_type,
        coalesce(pa.file_size, source.byte_size) as byte_size,
        null::text as evidence_type,
        'REGISTERED'::text as status,
        null::timestamptz as verified_at,
        case
          when source.storage_business_state = 'ACTIVE' and source.restore_state = 'READY'
            and coalesce(source.byte_size, 0) > 0 then 'REGISTERED_STORAGE_READY'
          else 'STORAGE_NOT_VERIFIED'
        end as storage_state
      from bridge_production_assets pa
      left join bridge_assets source
        on source.id = pa.tags->>'source_asset_id'
       and source.title_id = pa.title_id
      where pa.title_id = ${title.id}
        and pa.category = 'documents'
        and pa.tags->>'link_type' = 'metadata_reference'
        and pa.tags->>'source_table' = 'bridge_assets'
      order by file_name asc
    `;
    return {
      documents: rows.map((row) => ({
        id: row.id,
        sourceKind: row.source_kind,
        fileName: row.file_name,
        documentType: row.document_type,
        contentType: row.content_type,
        byteSize: Number(row.byte_size ?? 0),
        evidenceType: row.evidence_type,
        status: row.status,
        verifiedAt: row.verified_at,
        storageState: row.storage_state,
        reviewablePdf: Boolean(row.content_type?.toLowerCase().includes("pdf")) &&
          (row.source_kind === "creator_document"
            ? row.status === "VERIFIED" && row.storage_state === "VERIFIED"
            : row.storage_state === "REGISTERED_STORAGE_READY"),
      })),
    };
  });

/**
 * Returns a short-lived, server-authorized read URL for a private PDF linked
 * either through the Production asset register or the canonical title-document
 * evidence link. The browser never receives an OCI object key or credentials.
 * This is a document-access action, not a legal approval or rights transition.
 */
export const requestProductionDocumentReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reviewInput)
  .handler(async ({ context, data }) => {
    const { actor, title } = await requireLegalReviewer(context.userId, data.titleId);
    const sql = await getSql();
    let document: ReviewableDocument | undefined;

    if (data.productionAssetId) {
      const rows = await sql<ReviewableDocument>`
        select
          pa.id as document_id,
          pa.file_name,
          pa.file_size,
          pa.content_type,
          source.s3_key as source_key,
          source.byte_size as source_byte_size,
          source.content_type as source_content_type,
          source.storage_business_state,
          source.restore_state,
          null::text as evidence_type,
          'production_asset'::text as source_kind
        from bridge_production_assets pa
        join bridge_assets source
          on source.id = pa.tags->>'source_asset_id'
         and source.title_id = pa.title_id
        where pa.id = ${data.productionAssetId}
          and pa.title_id = ${title.id}
          and pa.category = 'documents'
          and pa.tags->>'link_type' = 'metadata_reference'
          and pa.tags->>'source_table' = 'bridge_assets'
          and coalesce(source.byte_size, 0) > 0
        limit 1
      `;
      document = rows[0];
    } else if (data.creatorDocumentId) {
      const rows = await sql<ReviewableDocument>`
        select
          d.id as document_id,
          d.file_name,
          d.byte_size as file_size,
          d.content_type,
          d.storage_key as source_key,
          d.byte_size as source_byte_size,
          d.content_type as source_content_type,
          'ACTIVE'::text as storage_business_state,
          'READY'::text as restore_state,
          l.evidence_type,
          'creator_document'::text as source_kind
        from bridge_title_document_links l
        join bridge_creator_documents d on d.id = l.document_id
        where l.title_id = ${title.id}
          and d.id = ${data.creatorDocumentId}
          and d.status = 'VERIFIED'
          and d.verified_at is not null
          and d.revoked_at is null
          and d.content_type ilike '%pdf%'
          and coalesce(d.byte_size, 0) > 0
        limit 1
      `;
      document = rows[0];
    }

    if (!document) throw new Error("Verified linked PDF document not found");
    if (document.storage_business_state !== "ACTIVE" || document.restore_state !== "READY") {
      throw new Error("Document storage is not currently readable; no review URL was issued");
    }
    if (!document.content_type?.toLowerCase().includes("pdf") &&
        !document.source_content_type?.toLowerCase().includes("pdf")) {
      throw new Error("Only PDF evidence can be opened in the legal document reviewer");
    }

    const { verifyObject, signDownload, fetchObjectResponse } = await import("./oci-object-storage.server");
    const object = await verifyObject(document.source_key, document.source_content_type);
    if (Number(document.source_byte_size) !== object.byteSize ||
        Number(document.file_size) !== object.byteSize) {
      throw new Error("Stored document size does not match its verified Bridge document reference");
    }
    const pdfResponse = await fetchObjectResponse(document.source_key);
    if (!pdfResponse.ok || !pdfResponse.body) {
      throw new Error(`Private PDF fetch failed (${pdfResponse.status})`);
    }
    const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
    if (pdfBytes.byteLength !== object.byteSize) {
      throw new Error("PDF bytes changed during secure review fetch");
    }
    const extraction = extractPdfText(pdfBytes);
    const signed = await signDownload({ key: document.source_key, expiresIn: 300 });

    await writeAudit({
      actorUserId: actor.userId,
      action: "legal_evidence.document_opened",
      entityType: document.source_kind === "creator_document" ? "bridge_creator_document" : "bridge_production_asset",
      entityId: document.document_id,
      metadata: {
        titleId: title.id,
        evidenceType: document.evidence_type,
        byteSize: object.byteSize,
        contentType: object.contentType,
        extractionStatus: extraction.status,
        extractedCharacterCount: extraction.characterCount,
      },
    });

    return {
      fileName: document.file_name,
      contentType: object.contentType || document.content_type || "application/pdf",
      byteSize: object.byteSize,
      expiresInSeconds: 300,
      extractionStatus: extraction.status,
      extractedText: extraction.text,
      extractionNote: extraction.status === "OCR_REQUIRED"
        ? "No usable text layer was found. OCR is required; do not treat this as a completed legal review."
        : "Text layer extracted for reviewer assistance only; legal conclusions require human verification.",
      url: signed.url,
    };
  });


const evidenceDecisionInput = z.object({
  titleId: z.string().min(8),
  sourceKind: z.enum(["creator_document", "production_asset"]),
  documentId: z.string().min(8),
  decision: z.enum(["ACCEPTED_AS_EVIDENCE", "REQUEST_CHANGES", "REJECTED_AS_EVIDENCE"]),
  reason: z.string().trim().min(8).max(2000),
});

/**
 * Records an independent Legal Reviewer decision about one verified document.
 * It intentionally does not approve a rights grant, close a legal case, change
 * title lifecycle, authorize a license or publish to Loop.
 */
export const submitLegalEvidenceDecision = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(evidenceDecisionInput)
  .handler(async ({ context, data }) => {
    const { actor, title } = await requireLegalReviewer(context.userId, data.titleId);
    if (!canSubmitLegalEvidenceDecision(actor)) {
      throw new Error("Only an assigned Legal Reviewer may record an evidence decision");
    }
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      await assertActiveTitleLegalReviewerAssignment(tx, actor.userId, title.id);
      let verified = false;
      if (data.sourceKind === "creator_document") {
        const rows = await tx<{ id: string }>`
          select d.id
          from bridge_title_document_links l
          join bridge_creator_documents d on d.id = l.document_id
          where l.title_id = ${title.id}
            and d.id = ${data.documentId}
            and d.status = 'VERIFIED'
            and d.verified_at is not null
            and d.revoked_at is null
            and d.content_type ilike '%pdf%'
            and coalesce(d.byte_size, 0) > 0
          limit 1
          for share of d
        `;
        verified = rows.length === 1;
      } else {
        const rows = await tx<{ id: string }>`
          select pa.id
          from bridge_production_assets pa
          join bridge_assets source
            on source.id = pa.tags->>'source_asset_id'
           and source.title_id = pa.title_id
          where pa.id = ${data.documentId}
            and pa.title_id = ${title.id}
            and pa.category = 'documents'
            and pa.tags->>'link_type' = 'metadata_reference'
            and pa.tags->>'source_table' = 'bridge_assets'
            and coalesce(source.byte_size, 0) > 0
            and source.storage_business_state = 'ACTIVE'
            and source.restore_state = 'READY'
            and coalesce(pa.content_type, source.content_type) ilike '%pdf%'
          limit 1
          for share of pa, source
        `;
        verified = rows.length === 1;
      }
      if (!verified) {
        throw new Error("Evidence is not a verified, title-scoped PDF; no decision was recorded");
      }
      const rows = await tx<{ id: string; reviewed_at: string }>`
        insert into bridge_legal_evidence_reviews
          (title_id, source_kind, document_id, decision, reason, reviewer_user_id)
        values
          (${title.id}, ${data.sourceKind}, ${data.documentId}, ${data.decision}, ${data.reason}, ${actor.userId})
        returning id, reviewed_at
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal_evidence.document_decision",
        entityType: data.sourceKind === "creator_document" ? "bridge_creator_document" : "bridge_production_asset",
        entityId: data.documentId,
        metadata: {
          titleId: title.id,
          decisionId: rows[0].id,
          decision: data.decision,
          reason: data.reason,
          workflowEffect: "NONE_TITLE_RIGHTS_LICENSE_PUBLICATION_UNCHANGED",
        },
      }, tx);
      return { id: rows[0].id, decision: data.decision, reviewedAt: rows[0].reviewed_at };
    });
  });

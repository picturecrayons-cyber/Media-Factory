import { randomUUID } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { canSubmitLegalEvidence, canReadLegalReviewData } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";

const evidenceTypes = [
  "OWNERSHIP_AGREEMENT",
  "CHAIN_OF_TITLE",
  "AUTHORIZATION_LETTER",
  "DISTRIBUTION_AGREEMENT",
  "OTHER",
] as const;
const contentTypes = ["application/pdf", "image/jpeg", "image/png"] as const;
const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024;

function assertClaimOwner(
  actor: Awaited<ReturnType<typeof requireVerifiedActor>>,
  title: NonNullable<Awaited<ReturnType<typeof loadTitle>>>,
) {
  if (!canSubmitLegalEvidence(actor, title)) throw new Error("Not found");
}

export const requestLegalEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(64),
    documentType: z.enum(evidenceTypes),
    fileName: z.string().trim().min(1).max(160),
    contentType: z.enum(contentTypes),
    byteSize: z.number().int().positive().max(MAX_EVIDENCE_BYTES),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    assertClaimOwner(actor, title);
    if (!["DRAFT", "UPLOADING", "PREPARING", "RIGHTS_REVIEW"].includes(title.status)) {
      throw new Error("Evidence upload is closed for this claim");
    }

    const safeName = data.fileName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "evidence";
    const documentId = randomUUID();
    const objectKey = `bridge-legal-evidence/${title.id}/${documentId}-${safeName}`;
    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key: objectKey, contentType: data.contentType, expiresIn: 900 });
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_legal_evidence_documents
          (id,title_id,submitted_by,document_type,file_name,object_key,content_type,expected_byte_size)
        values
          (${documentId},${title.id},${actor.userId},${data.documentType},${data.fileName},
           ${objectKey},${data.contentType},${data.byteSize})
      `;
      await tx`
        insert into bridge_legal_evidence_events
          (document_id,title_id,actor_user_id,action,metadata)
        values (${documentId},${title.id},${actor.userId},'UPLOAD_REQUESTED',
          ${JSON.stringify({ documentType: data.documentType, expectedByteSize: data.byteSize })}::jsonb)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal.evidence.upload_requested",
        entityType: "bridge_legal_evidence_document",
        entityId: documentId,
        metadata: { titleId: title.id, documentType: data.documentType },
      }, tx);
    });
    return { documentId, ...signed, expiresIn: 900, requiredContentType: data.contentType };
  });

export const confirmLegalEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const [document] = await sql<{
      id: string;
      title_id: string;
      submitted_by: string;
      object_key: string;
      content_type: string;
      expected_byte_size: number;
      status: string;
    }>`
      select id,title_id,submitted_by,object_key,content_type,expected_byte_size,status
      from bridge_legal_evidence_documents where id=${data.documentId} limit 1
    `;
    if (!document || document.submitted_by !== actor.userId) throw new Error("Not found");
    const title = await loadTitle(document.title_id);
    if (!title) throw new Error("Not found");
    assertClaimOwner(actor, title);
    if (document.status === "UPLOAD_VERIFIED") return { documentId: document.id, status: document.status };
    if (document.status !== "PENDING_UPLOAD") throw new Error("Evidence upload is not pending");

    const { verifyObject } = await import("./oci-object-storage.server");
    const object = await verifyObject(document.object_key, document.content_type);
    if (
      object.byteSize !== Number(document.expected_byte_size) ||
      object.byteSize <= 0 ||
      object.byteSize > MAX_EVIDENCE_BYTES ||
      !object.etag
    ) {
      await sql.transaction(async (tx) => {
        const changed = await tx`
          update bridge_legal_evidence_documents
          set status='UPLOAD_REJECTED', byte_size=${object.byteSize}, etag=${object.etag},
              confirmed_by=${actor.userId}, verified_at=null
          where id=${document.id} and status='PENDING_UPLOAD'
          returning id
        `;
        if (changed.length) {
          await tx`
            insert into bridge_legal_evidence_events
              (document_id,title_id,actor_user_id,action,metadata)
            values (${document.id},${title.id},${actor.userId},'UPLOAD_REJECTED',
              ${JSON.stringify({ actualByteSize: object.byteSize, expectedByteSize: Number(document.expected_byte_size) })}::jsonb)
          `;
        }
      });
      throw new Error("Uploaded evidence size or integrity metadata did not match the request");
    }

    await sql.transaction(async (tx) => {
      const changed = await tx`
        update bridge_legal_evidence_documents
        set status='UPLOAD_VERIFIED',byte_size=${object.byteSize},etag=${object.etag},
            confirmed_by=${actor.userId},verified_at=now()
        where id=${document.id} and status='PENDING_UPLOAD'
        returning id
      `;
      if (!changed.length) throw new Error("Evidence upload was already confirmed");
      await tx`
        insert into bridge_legal_evidence_events
          (document_id,title_id,actor_user_id,action,metadata)
        values (${document.id},${title.id},${actor.userId},'UPLOAD_VERIFIED',
          ${JSON.stringify({ byteSize: object.byteSize, etag: object.etag })}::jsonb)
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal.evidence.upload_verified",
        entityType: "bridge_legal_evidence_document",
        entityId: document.id,
        metadata: { titleId: title.id, byteSize: object.byteSize },
      }, tx);
    });
    return { documentId: document.id, status: "UPLOAD_VERIFIED" as const };
  });

/** Owner sees only their own document type/status; never reviewer notes or private object keys. */
export const getMyLegalEvidenceStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(64) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    assertClaimOwner(actor, title);
    const sql = await getSql();
    const documents = await sql<{ id: string; document_type: string; status: string; created_at: string | Date }>`
      select id,document_type,status,created_at
      from bridge_legal_evidence_documents
      where title_id=${title.id} and submitted_by=${actor.userId}
      order by created_at desc
    `;
    return {
      documents: documents.map((document) => ({
        id: document.id,
        documentType: document.document_type,
        status: document.status,
        createdAt: new Date(document.created_at).toISOString(),
      })),
    };
  });

/** Legal Reviewer/Admin/Super Admin only. No general title-owner path reaches this API. */
export const listLegalEvidenceForReview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(64) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadLegalReviewData(actor)) throw new Error("Forbidden");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    const sql = await getSql();
    const documents = await sql<{
      id: string;
      document_type: string;
      file_name: string;
      content_type: string;
      byte_size: number | null;
      status: string;
      submitted_by: string;
      created_at: string | Date;
      verified_at: string | Date | null;
    }>`
      select id,document_type,file_name,content_type,byte_size,status,submitted_by,created_at,verified_at
      from bridge_legal_evidence_documents
      where title_id=${title.id}
      order by created_at desc
    `;
    const events = await sql<{
      id: string;
      document_id: string;
      actor_user_id: string;
      action: string;
      metadata_json: string;
      created_at: string | Date;
    }>`
      select id,document_id,actor_user_id,action,metadata::text as metadata_json,created_at
      from bridge_legal_evidence_events
      where title_id=${title.id}
      order by created_at desc
      limit 500
    `;
    return {
      documents,
      events: events.map((event) => ({
        ...event,
        created_at: new Date(event.created_at).toISOString(),
      })),
    };
  });

export const signLegalEvidenceDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadLegalReviewData(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const [document] = await sql<{ id: string; title_id: string; object_key: string; status: string }>`
      select id,title_id,object_key,status
      from bridge_legal_evidence_documents where id=${data.documentId} limit 1
    `;
    if (!document || document.status !== "UPLOAD_VERIFIED") throw new Error("Not found");
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: document.object_key, expiresIn: 300 });
    await sql`
      insert into bridge_legal_evidence_events
        (document_id,title_id,actor_user_id,action,metadata)
      values (${document.id},${document.title_id},${actor.userId},'SIGNED_DOWNLOAD_ISSUED',
        ${JSON.stringify({ expiresIn: 300 })}::jsonb)
    `;
    await writeAudit({
      actorUserId: actor.userId,
      action: "legal.evidence.download_signed",
      entityType: "bridge_legal_evidence_document",
      entityId: document.id,
      metadata: { titleId: document.title_id },
    });
    return { ...signed, expiresIn: 300 };
  });

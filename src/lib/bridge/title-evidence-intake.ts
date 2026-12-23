import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canOperateOnTitle, type Actor } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";

const MAX_EVIDENCE_BYTES = 20 * 1024 * 1024;
const CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

async function ownerTitle(actor: Actor, titleId: string) {
  const title = await loadTitle(titleId);
  if (!title || !canOperateOnTitle(actor, title, "title.update_own", "title.license")) {
    throw new Error("You do not have permission to upload evidence for this title");
  }
  if (!["independent_creator", "studio"].includes(actor.accountType)) {
    throw new Error("Only the title owner or an authorised Studio member can submit title evidence");
  }
  if (title.ownerAccountType === "studio" &&
      (!actor.organizationId || actor.organizationId !== title.ownerOrganizationId)) {
    throw new Error("Studio organisation does not match this title");
  }
  if (title.ownerAccountType === "independent_creator" && title.ownerUserId !== actor.userId) {
    throw new Error("Creator account does not own this title");
  }
  return title;
}

export const listOwnTitleEvidence = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(160) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await ownerTitle(actor, data.titleId);
    const sql = await getSql();
    const documents = await sql<{
      id: string; document_type: string; file_name: string; content_type: string;
      byte_size: number | null; status: string; created_at: string | Date; legal_decision: string | null;
    }>`select d.id,d.document_type,d.file_name,d.content_type,d.byte_size,d.status,d.created_at,
        review.decision as legal_decision
      from bridge_creator_documents d
      join bridge_title_document_links l on l.document_id=d.id
      left join lateral (
        select r.decision
        from bridge_legal_evidence_reviews r
        where r.title_id=l.title_id and r.document_id=d.id and r.source_kind='creator_document'
        order by r.reviewed_at desc limit 1
      ) review on true
      where l.title_id=${title.id}
        and l.evidence_type='OWNERSHIP_CHAIN_OF_TITLE'
        and d.document_type='OWNERSHIP_CHAIN_OF_TITLE'
        and (d.owner_user_id=${actor.userId}
          or (d.owner_account_type='studio' and d.owner_organization_id=${actor.organizationId ?? null}))
        and d.revoked_at is null
      order by d.created_at desc limit 20`;
    return { documents: documents.map((d) => ({
      id: d.id, documentType: d.document_type, fileName: d.file_name,
      contentType: d.content_type, byteSize: d.byte_size == null ? null : Number(d.byte_size),
      status: d.status, legalDecision: d.legal_decision,
      createdAt: d.created_at instanceof Date ? d.created_at.toISOString() : String(d.created_at),
    })) };
  });

export const requestTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(160),
    documentType: z.literal("OWNERSHIP_CHAIN_OF_TITLE"),
    filename: z.string().trim().min(1).max(160),
    contentType: z.enum(CONTENT_TYPES),
    byteSize: z.number().int().positive().max(MAX_EVIDENCE_BYTES),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await ownerTitle(actor, data.titleId);
    const id = randomBytes(16).toString("hex");
    const safeName = data.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
    const scope = title.ownerAccountType === "studio"
      ? `studio/${title.ownerOrganizationId}`
      : `creator/${actor.userId}`;
    const key = `creator-title-evidence/${scope}/${title.id}/${id}-${safeName}`;
    const sql = await getSql();
    await sql`insert into bridge_creator_documents
      (id,owner_user_id,owner_account_type,owner_organization_id,document_type,file_name,
       content_type,byte_size,storage_key,status,created_by)
      values (${id},${actor.userId},${title.ownerAccountType},${title.ownerOrganizationId ?? null},
        'OWNERSHIP_CHAIN_OF_TITLE',${data.filename},${data.contentType},${data.byteSize},
        ${key},'PENDING_UPLOAD',${actor.userId})`;
    try {
      const { signUpload } = await import("./oci-object-storage.server");
      const signed = await signUpload({ key, contentType: data.contentType, expiresIn: 900 });
      await writeAudit({
        actorUserId: actor.userId, action: "title.evidence_upload_signed",
        entityType: "bridge_title", entityId: title.id,
        metadata: { documentId: id, evidenceType: "OWNERSHIP_CHAIN_OF_TITLE", ownerAccountType: title.ownerAccountType },
      });
      return { documentId: id, ...signed };
    } catch (error) {
      await sql`delete from bridge_creator_documents where id=${id} and status='PENDING_UPLOAD'`;
      throw error;
    }
  });

export const confirmTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(160), documentId: z.string().min(8).max(160) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await ownerTitle(actor, data.titleId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [doc] = await tx<{
        id: string; storage_key: string; document_type: string; content_type: string; byte_size: number;
        status: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null;
      }>`select id,storage_key,document_type,content_type,byte_size,status,owner_user_id,owner_account_type,owner_organization_id
        from bridge_creator_documents where id=${data.documentId} for update`;
      if (!doc ||
          doc.document_type !== "OWNERSHIP_CHAIN_OF_TITLE" ||
          doc.owner_user_id !== actor.userId ||
          doc.owner_account_type !== title.ownerAccountType ||
          (doc.owner_account_type === "studio"
            ? doc.owner_organization_id !== title.ownerOrganizationId
            : doc.owner_user_id !== actor.userId) ||
          !doc.storage_key.includes(`/${title.id}/`)) {
        throw new Error("Evidence upload does not belong to this title and account");
      }
      const existing = await tx<{ id: string }>`select id from bridge_title_document_links
        where title_id=${title.id} and document_id=${doc.id}
          and evidence_type='OWNERSHIP_CHAIN_OF_TITLE' limit 1`;
      if (existing[0]) return { documentId: doc.id, status: doc.status, linked: true, alreadyConfirmed: true };
      if (doc.status !== "PENDING_UPLOAD") throw new Error("Evidence upload is not awaiting confirmation");
      const { verifyObject, sealVerifiedObject, deleteObject } = await import("./oci-object-storage.server");
      const uploaded = await verifyObject(doc.storage_key, doc.content_type);
      if (uploaded.byteSize !== Number(doc.byte_size) || uploaded.byteSize <= 0 ||
          uploaded.byteSize > MAX_EVIDENCE_BYTES || !uploaded.etag) {
        throw new Error("Uploaded evidence size or object verification did not match the submitted file");
      }
      const sealedKey = doc.storage_key.replace("creator-title-evidence/", "creator-title-evidence-sealed/");
      const sealed = await sealVerifiedObject(doc.storage_key, sealedKey, uploaded.etag);
      if (sealed.byteSize !== uploaded.byteSize || !sealed.etag) {
        throw new Error("Sealed evidence verification did not match the uploaded object");
      }
      // OCI ETag is not assumed to be a SHA-256 checksum. Keep the optional checksum_sha256 field unchanged until a real content digest is available.
      await tx`update bridge_creator_documents
        set storage_key=${sealedKey},byte_size=${sealed.byteSize},status='VERIFIED',
            verified_at=now(),updated_at=now()
        where id=${doc.id} and status='PENDING_UPLOAD'`;
      await tx`insert into bridge_title_document_links
        (id,title_id,document_id,evidence_type,linked_by)
        values (${randomBytes(16).toString("hex")},${title.id},${doc.id},
          'OWNERSHIP_CHAIN_OF_TITLE',${actor.userId})
        on conflict (title_id,document_id,evidence_type) do nothing`;
      const [requirement] = await tx<{ id: string }>`insert into bridge_title_evidence_requirements
        (title_id,evidence_key,label,reviewer_role,status,latest_document_id,created_by,updated_by)
        values (${title.id},'OWNERSHIP_CHAIN_OF_TITLE','Ownership / chain of title','LEGAL',
          'RECEIVED',${doc.id},${actor.userId},${actor.userId})
        on conflict (title_id,evidence_key) do update set
          status='RECEIVED',latest_document_id=excluded.latest_document_id,
          updated_by=excluded.updated_by,updated_at=now()
        returning id`;
      await tx`insert into bridge_title_evidence_events
        (title_id,requirement_id,document_id,actor_user_id,event_type,event_data)
        values (${title.id},${requirement?.id ?? null},${doc.id},${actor.userId},
          'DOCUMENT_RECEIVED',jsonb_build_object('evidenceType','OWNERSHIP_CHAIN_OF_TITLE','sealed',true))`;
      await writeAudit({
        actorUserId: actor.userId, action: "title.evidence_document_received",
        entityType: "bridge_title", entityId: title.id,
        metadata: { documentId: doc.id, evidenceType: "OWNERSHIP_CHAIN_OF_TITLE", sealed: true },
      }, tx);
      await deleteObject(doc.storage_key).catch(() => undefined);
      return { documentId: doc.id, status: "VERIFIED", linked: true, alreadyConfirmed: false };
    });
  });

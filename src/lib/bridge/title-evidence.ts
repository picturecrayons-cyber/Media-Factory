import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canOperateOnTitle } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";

const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const EVIDENCE_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

const requestInput = z.object({
  titleId: z.string().min(8).max(160),
  filename: z.string().min(1).max(160),
  contentType: z.enum(EVIDENCE_CONTENT_TYPES),
  byteSize: z.number().int().positive().max(MAX_EVIDENCE_BYTES),
});

export const requestTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(requestInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.update_own", "title.license")) {
      throw new Error("You are not authorised to upload evidence for this title");
    }
    const sql = await getSql();
    const [requested] = await sql<{ allowed: boolean }>`
      select exists (
        select 1 from bridge_title_licenses
        where title_id=${title.id} and owner_user_id=${title.ownerUserId}
          and status in ('OWNER_ACCEPTED','APPROVED','AUTHORIZED','SUSPENDED')
      ) as allowed`;
    if (!requested?.allowed) {
      throw new Error("A chain-of-title upload can be started only when Bridge has requested this evidence for the title");
    }

    const id = randomBytes(16).toString("hex");
    const safeName = data.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
    const key = `creator-evidence/${title.ownerUserId}/${title.id}/ownership-chain-of-title/${id}-${safeName}`;
    await sql`
      insert into bridge_creator_documents
        (id,owner_user_id,owner_account_type,owner_organization_id,document_type,
         file_name,content_type,byte_size,storage_key,status,created_by)
      values (${id},${title.ownerUserId},${title.ownerAccountType},
        ${title.ownerOrganizationId ?? null},'OWNERSHIP_CHAIN_OF_TITLE',
        ${data.filename},${data.contentType},${data.byteSize},${key},
        'PENDING_UPLOAD',${actor.userId})`;

    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key, contentType: data.contentType, expiresIn: 900 });
    await writeAudit({
      actorUserId: actor.userId, action: "title.evidence_upload_signed",
      entityType: "bridge_creator_document", entityId: id,
      metadata: { titleId: title.id, evidenceType: "OWNERSHIP_CHAIN_OF_TITLE", byteSize: data.byteSize },
    });
    return { documentId: id, ...signed };
  });

const confirmInput = z.object({
  titleId: z.string().min(8).max(160),
  documentId: z.string().min(16).max(80),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  byteSize: z.number().int().positive().max(MAX_EVIDENCE_BYTES),
});

export const confirmTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(confirmInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.update_own", "title.license")) {
      throw new Error("You are not authorised to confirm evidence for this title");
    }
    const sql = await getSql();
    const [doc] = await sql<{
      id: string; owner_user_id: string; owner_account_type: string;
      owner_organization_id: string | null; document_type: string;
      content_type: string; byte_size: number | null; storage_key: string;
      status: string; checksum_sha256: string | null;
    }>`
      select id,owner_user_id,owner_account_type,owner_organization_id,document_type,
             content_type,byte_size,storage_key,status,checksum_sha256
      from bridge_creator_documents
      where id=${data.documentId} and owner_user_id=${title.ownerUserId}
        and document_type='OWNERSHIP_CHAIN_OF_TITLE' limit 1`;
    if (!doc) throw new Error("Evidence upload not found");
    if (doc.status === "VERIFIED") {
      return { documentId: doc.id, status: "RECEIVED" as const, reviewStatus: "LEGAL_REVIEW_PENDING" as const };
    }
    if (doc.status !== "PENDING_UPLOAD" || Number(doc.byte_size) !== data.byteSize ||
        doc.owner_account_type !== title.ownerAccountType ||
        doc.owner_organization_id !== (title.ownerOrganizationId ?? null)) {
      throw new Error("Evidence upload metadata does not match this title or file");
    }

    const { verifyObject, verifyObjectSha256, sealVerifiedObject, deleteObject } =
      await import("./oci-object-storage.server");
    const uploaded = await verifyObject(doc.storage_key, doc.content_type);
    if (uploaded.byteSize !== data.byteSize || !uploaded.etag) {
      throw new Error("Uploaded file size or OCI verification does not match the selected file");
    }
    await verifyObjectSha256(doc.storage_key, data.sha256.toLowerCase(), data.byteSize);

    const sealedKey = `${doc.storage_key}.verified/${doc.id}`;
    let sealed: Awaited<ReturnType<typeof verifyObject>> | null = null;
    try {
      const existing = await verifyObject(sealedKey, doc.content_type);
      if (existing.byteSize === data.byteSize && existing.etag) {
        await verifyObjectSha256(sealedKey, data.sha256.toLowerCase(), data.byteSize);
        sealed = existing;
      }
    } catch { sealed = null; }
    if (!sealed) {
      sealed = await sealVerifiedObject(doc.storage_key, sealedKey, uploaded.etag);
      if (sealed.byteSize !== data.byteSize || !sealed.etag) {
        throw new Error("Sealed evidence copy failed verification");
      }
      await verifyObjectSha256(sealedKey, data.sha256.toLowerCase(), data.byteSize);
    }

    await sql.transaction(async (tx) => {
      const [locked] = await tx<{ status: string; storage_key: string }>`
        select status,storage_key from bridge_creator_documents where id=${doc.id} for update`;
      if (!locked) throw new Error("Evidence upload not found");
      if (locked.status === "VERIFIED") return;
      if (locked.status !== "PENDING_UPLOAD" || locked.storage_key !== doc.storage_key) {
        throw new Error("Evidence upload state changed; refresh and retry");
      }
      const [requirement] = await tx<{ id: string }>`
        insert into bridge_title_evidence_requirements
          (title_id,evidence_key,label,reviewer_role,status,latest_document_id,created_by,updated_by)
        values (${title.id},'OWNERSHIP_CHAIN_OF_TITLE','Ownership / chain-of-title','LEGAL',
                'RECEIVED',${doc.id},${actor.userId},${actor.userId})
        on conflict (title_id,evidence_key) do update
          set label='Ownership / chain-of-title',reviewer_role='LEGAL',status='RECEIVED',
              latest_document_id=excluded.latest_document_id,updated_by=excluded.updated_by,updated_at=now()
        returning id`;
      await tx`
        insert into bridge_title_document_links (id,title_id,document_id,evidence_type,linked_by)
        values (${`evidence-link-${doc.id}`},${title.id},${doc.id},'OWNERSHIP_CHAIN_OF_TITLE',${actor.userId})
        on conflict (title_id,document_id,evidence_type) do nothing`;
      const updated = await tx`
        update bridge_creator_documents
        set status='VERIFIED',storage_key=${sealedKey},
            checksum_sha256=${data.sha256.toLowerCase()},verified_at=now(),updated_at=now()
        where id=${doc.id} and status='PENDING_UPLOAD' returning id`;
      if (!updated[0]) throw new Error("Evidence could not be sealed into the private vault");
      await tx`
        insert into bridge_title_evidence_events
          (title_id,requirement_id,document_id,actor_user_id,event_type,event_data)
        values (${title.id},${requirement.id},${doc.id},${actor.userId},'DOCUMENT_RECEIVED',
          ${JSON.stringify({ evidenceType: "OWNERSHIP_CHAIN_OF_TITLE", byteSize: data.byteSize, sha256: data.sha256.toLowerCase() })}::jsonb)`;
      await tx`
        insert into bridge_notifications
          (event_key,recipient_user_id,category,title,message,target_path,source_type,source_id)
        select ${`title-evidence-received:${doc.id}:`} || recipients.user_id,
          recipients.user_id,'LICENSING','Chain-of-title evidence received',
          ${`The owner uploaded chain-of-title evidence for ${title.name}. It is sealed in the private vault and awaits independent Legal review.`},
          ${`/title/${title.id}?tab=licensing`},'bridge_title',${title.id}
        from (
          select user_id from bridge_profiles where internal_role='super_admin'
          union
          select reviewer_user_id as user_id from bridge_title_legal_reviewer_assignments
          where title_id=${title.id} and reviewer_role='LEGAL' and status='ACTIVE'
        ) recipients on conflict (event_key) do nothing`;
      await writeAudit({
        actorUserId: actor.userId, action: "title.evidence_uploaded",
        entityType: "bridge_creator_document", entityId: doc.id,
        metadata: { titleId: title.id, evidenceType: "OWNERSHIP_CHAIN_OF_TITLE",
          byteSize: data.byteSize, sha256: data.sha256.toLowerCase(), reviewStatus: "LEGAL_REVIEW_PENDING" },
      }, tx);
    });
    await deleteObject(doc.storage_key).catch(() => undefined);
    return { documentId: doc.id, status: "RECEIVED" as const, reviewStatus: "LEGAL_REVIEW_PENDING" as const };
  });

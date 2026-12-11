import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { canMutateTitle } from "./rbac";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { signUpload, verifyObject, verifyObjectSha256, sealVerifiedObject, deleteObject, signDownload } from "./oci-object-storage.server";
import { canInspectTitleEvidence, canReviewTitleEvidence, requiredProfileRole, type TitleEvidenceReviewRole } from "./title-evidence-policy";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const REVIEW_ROLES = ["LEGAL", "RIGHTS", "QC", "DISTRIBUTION"] as const;
const REVIEW_DECISIONS = ["VERIFIED", "REJECTED"] as const;

type TitleEvidenceChecklistRow = {
  id: string;
  evidenceKey: string;
  label: string;
  reviewerRole: string;
  status: string;
  updatedAt: string;
  documentId?: string | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  sha256?: string | null;
  uploadedBy?: string | null;
  receivedAt?: string | null;
};

const TEMPLATES: Record<string, Array<{ key: string; label: string; role: TitleEvidenceReviewRole }>> = {
  jananam: [
    { key: "FIRST_PARTY_OWNERSHIP_DECLARATION", label: "First-party ownership declaration", role: "LEGAL" },
    { key: "PRODUCER_BANNER_PROOF", label: "Producer and banner proof", role: "LEGAL" },
    { key: "COPYRIGHT_OWNERSHIP", label: "Copyright ownership proof", role: "LEGAL" },
    { key: "CURRENT_RIGHTS_HOLDER", label: "Current rights holder declaration", role: "LEGAL" },
    { key: "AUTHORIZED_SIGNATORY", label: "Authorized signatory proof", role: "LEGAL" },
    { key: "SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", label: "Signed rights / distribution agreement", role: "LEGAL" },
    { key: "TITLE_SPECIFIC_RIGHTS_SCOPE", label: "Documented territory, language and exploitation scope", role: "RIGHTS" },
    { key: "RIGHTS_DATES", label: "Rights start and end dates", role: "RIGHTS" },
    { key: "RIGHTS_RESTRICTIONS", label: "Rights restrictions and exclusions", role: "RIGHTS" },
    { key: "MASTER_ASSET_VERSION", label: "Current master asset-version reference", role: "QC" },
    { key: "ARTWORK_ASSET_VERSION", label: "Current poster and artwork version reference", role: "QC" },
    { key: "OTT_PACKAGING_METADATA", label: "OTT packaging and metadata", role: "DISTRIBUTION" },
    { key: "DELIVERY_STORAGE_EVIDENCE", label: "Delivery and storage evidence", role: "DISTRIBUTION" },
  ],
  pranayam: [
    { key: "FIRST_PARTY_OWNERSHIP_DECLARATION", label: "First-party ownership declaration", role: "LEGAL" },
    { key: "ORIGINAL_FILM_OWNERSHIP", label: "Original film ownership evidence", role: "LEGAL" },
    { key: "LANGUAGE_VERSION_AUTHORIZATION", label: "Language-version / dubbing authorization (if applicable)", role: "LEGAL" },
    { key: "PRODUCER_BANNER_PROOF", label: "Producer and banner proof", role: "LEGAL" },
    { key: "COPYRIGHT_OWNERSHIP", label: "Copyright owner declaration", role: "LEGAL" },
    { key: "AUTHORIZED_SIGNATORY", label: "Authorized signatory proof", role: "LEGAL" },
    { key: "SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", label: "Signed rights / distribution agreement", role: "LEGAL" },
    { key: "TITLE_SPECIFIC_RIGHTS_SCOPE", label: "Documented territory, language and exploitation scope", role: "RIGHTS" },
    { key: "RIGHTS_DATES", label: "Rights start and end dates", role: "RIGHTS" },
    { key: "RIGHTS_RESTRICTIONS", label: "Rights restrictions and exclusions", role: "RIGHTS" },
    { key: "TELUGU_MASTER_ARTWORK_VERSIONS", label: "Telugu master and artwork version references", role: "QC" },
    { key: "OTT_PACKAGING_METADATA", label: "OTT packaging and metadata", role: "DISTRIBUTION" },
    { key: "DELIVERY_STORAGE_EVIDENCE", label: "Delivery and storage evidence", role: "DISTRIBUTION" },
  ],
  malayalakkara: [
    { key: "THIRD_PARTY_OWNERSHIP_CLAIM", label: "Third-party ownership claim and supporting source", role: "LEGAL" },
    { key: "ORIGINAL_OWNERSHIP_CHAIN", label: "Original ownership chain", role: "LEGAL" },
    { key: "SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", label: "Signed rights / distribution agreement", role: "LEGAL" },
    { key: "COPYRIGHT_OWNERSHIP", label: "Copyright owner declaration", role: "LEGAL" },
    { key: "CURRENT_RIGHTS_HOLDER", label: "Current rights holder declaration", role: "LEGAL" },
    { key: "AUTHORIZED_SIGNATORY", label: "Authorized signatory proof", role: "LEGAL" },
    { key: "CRAYONS_DISTRIBUTION_AUTHORITY", label: "Crayons Pictures distribution authority", role: "LEGAL" },
    { key: "TITLE_SPECIFIC_RIGHTS_SCOPE", label: "Documented territory, language and exploitation scope", role: "RIGHTS" },
    { key: "RIGHTS_DATES", label: "Rights start and end dates", role: "RIGHTS" },
    { key: "RIGHTS_RESTRICTIONS", label: "Rights restrictions and exclusions", role: "RIGHTS" },
    { key: "MASTER_ASSET_VERSION", label: "Current master asset-version reference", role: "QC" },
    { key: "ARTWORK_ASSET_VERSION", label: "Current poster and artwork version reference", role: "QC" },
    { key: "OTT_PACKAGING_METADATA", label: "OTT packaging and metadata", role: "DISTRIBUTION" },
    { key: "DELIVERY_STORAGE_EVIDENCE", label: "Delivery and storage evidence", role: "DISTRIBUTION" },
  ],
  koodal: [
    { key: "FIRST_PARTY_OWNERSHIP_DECLARATION", label: "First-party ownership declaration", role: "LEGAL" },
    { key: "PRODUCER_BANNER_PROOF", label: "Producer and banner proof", role: "LEGAL" },
    { key: "COPYRIGHT_OWNERSHIP", label: "Copyright ownership evidence", role: "LEGAL" },
    { key: "CURRENT_RIGHTS_HOLDER", label: "Current rights holder declaration", role: "LEGAL" },
    { key: "AUTHORIZED_SIGNATORY", label: "Authorized signatory proof", role: "LEGAL" },
    { key: "SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", label: "Signed rights / distribution agreement", role: "LEGAL" },
    { key: "TITLE_SPECIFIC_TVOD_SCOPE", label: "Title-specific language, territory and TVOD scope", role: "RIGHTS" },
    { key: "RIGHTS_DATES", label: "Documented rights start and end dates", role: "RIGHTS" },
    { key: "RIGHTS_RESTRICTIONS", label: "Documented rights restrictions and exclusions", role: "RIGHTS" },
    { key: "MASTER_ASSET_VERSION", label: "Current master asset-version reference", role: "QC" },
    { key: "ARTWORK_ASSET_VERSION", label: "Current poster and artwork version reference", role: "QC" },
    { key: "OTT_PACKAGING_METADATA", label: "OTT packaging and metadata", role: "DISTRIBUTION" },
    { key: "DELIVERY_STORAGE_EVIDENCE", label: "Delivery and storage evidence", role: "DISTRIBUTION" },
  ],
};

function assertSuperAdmin(actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
}

async function assertTitleOwner(actor: Awaited<ReturnType<typeof requireVerifiedActor>>, titleId: string) {
  if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
    throw new Error("Verified Creator or Studio owner access required");
  }
  const title = await loadTitle(titleId);
  if (!title || !canMutateTitle(actor, title, "title.update_own", "title.update_own")) {
    throw new Error("Only the verified title owner can submit evidence");
  }
  if (title.ownerAccountType === "studio") {
    if (!title.ownerOrganizationId || actor.organizationId !== title.ownerOrganizationId) {
      throw new Error("Active Studio organization membership required");
    }
    const sql = await getSql();
    const membership = await sql<{ active: boolean }>`
      select exists (
        select 1 from bridge_organization_memberships
        where organization_id = ${title.ownerOrganizationId}
          and user_id = ${actor.userId}
          and status = 'active'
          and membership_role in ('owner','admin')
      ) as active
    `;
    if (!membership[0]?.active) throw new Error("Active Studio owner/admin membership required");
  } else if (title.ownerUserId !== actor.userId) {
    throw new Error("Only the verified title owner can submit evidence");
  }
  return title;
}

function mapDocumentType(evidenceKey: string): {
  documentType: string;
  linkType: string;
} {
  if (evidenceKey.includes("DISTRIBUTION")) return { documentType: "DISTRIBUTION_AGREEMENT", linkType: "DISTRIBUTION_AGREEMENT" };
  if (evidenceKey.includes("AGREEMENT")) return { documentType: "FINISHED_FILM_AGREEMENT", linkType: "FINISHED_FILM_AGREEMENT" };
  if (evidenceKey.includes("OWNERSHIP") || evidenceKey.includes("COPYRIGHT") || evidenceKey.includes("RIGHTS_HOLDER")) {
    return { documentType: "OWNERSHIP_CHAIN_OF_TITLE", linkType: "OWNERSHIP_CHAIN_OF_TITLE" };
  }
  return { documentType: "OTHER", linkType: "OTHER" };
}

function safeFileName(value: string) {
  const safe = value.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 100);
  return safe.toLowerCase().endsWith(".pdf") ? safe : `${safe || "evidence"}.pdf`;
}


export const initializeTitleEvidenceChecklist = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    if (actor.internalRole) assertSuperAdmin(actor);
    else await assertTitleOwner(actor, title.id);
    const slug = title.slug.toLowerCase();
    const templateKey = Object.keys(TEMPLATES).find((key) => slug.includes(key));
    if (!templateKey) throw new Error("No approved evidence checklist template exists for this title");
    const sql = await getSql();
    let created = 0;
    await sql.transaction(async (tx) => {
      for (const item of TEMPLATES[templateKey]) {
        const rows = await tx<{ id: string }>`
          insert into bridge_title_evidence_requirements
            (title_id, evidence_key, label, reviewer_role, created_by, updated_by)
          values (${title.id}, ${item.key}, ${item.label}, ${item.role}, ${actor.userId}, ${actor.userId})
          on conflict (title_id, evidence_key) do nothing
          returning id
        `;
        if (rows[0]) {
          created += 1;
          await tx`
            insert into bridge_title_evidence_events
              (title_id, requirement_id, actor_user_id, event_type, event_data)
            values (${title.id}, ${rows[0].id}::uuid, ${actor.userId}, 'CHECKLIST_INITIALIZED',
              jsonb_build_object('evidenceKey', ${item.key}::text, 'reviewerRole', ${item.role}::text))
          `;
        }
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: "title_evidence.checklist_initialized",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { template: templateKey, created },
      }, tx);
    });
    return { titleId: title.id, created };
  });

export const getTitleEvidenceChecklist = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    const ownerView = !actor.internalRole && canMutateTitle(actor, title, "title.read_own", "title.read_own");
    const sql = await getSql();
    if (ownerView) {
      await assertTitleOwner(actor, title.id);
      return sql<TitleEvidenceChecklistRow & { ownerCorrectionNote: string | null }>`
        select id, evidence_key as "evidenceKey", label, reviewer_role as "reviewerRole",
          status, owner_correction_note as "ownerCorrectionNote", updated_at as "updatedAt"
        from bridge_title_evidence_requirements
        where title_id = ${title.id}
        order by reviewer_role, evidence_key
      `;
    }
    if (!actor.internalRole) throw new Error("Forbidden");
    const adminView = actor.internalRole === "admin" || actor.internalRole === "super_admin";
    // Admin/Super Admin receive operational checklist state only, never private document metadata.
    if (adminView) {
      return sql<TitleEvidenceChecklistRow>`
        select id, evidence_key as "evidenceKey", label, reviewer_role as "reviewerRole",
          status, updated_at as "updatedAt"
        from bridge_title_evidence_requirements
        where title_id = ${title.id}
        order by reviewer_role, evidence_key
      `;
    }
    const roles = actor.internalRole === "legal_reviewer" ? ["LEGAL", "RIGHTS"] : actor.internalRole === "qc_reviewer" ? ["QC"] : [];
    if (!roles.length) throw new Error("No evidence reviewer access for this internal role");
    const rows = await sql<TitleEvidenceChecklistRow>`
      select r.id, r.evidence_key as "evidenceKey", r.label, r.reviewer_role as "reviewerRole",
        r.status, r.updated_at as "updatedAt", d.id as "documentId",
        d.file_name as "fileName", d.byte_size as "fileSizeBytes", d.checksum_sha256 as "sha256",
        d.created_by as "uploadedBy", d.created_at as "receivedAt"
      from bridge_title_evidence_requirements r
      join bridge_title_legal_reviewer_assignments a
        on a.title_id = r.title_id and a.reviewer_role = r.reviewer_role
        and a.reviewer_user_id = ${actor.userId} and a.status = 'ACTIVE'
      left join bridge_creator_documents d on d.id = r.latest_document_id
      where r.title_id = ${title.id} and r.reviewer_role = any(${roles}::text[])
      order by r.reviewer_role, r.evidence_key
    `;
    if (!rows.length) throw new Error("No active reviewer assignment for this title");
    return rows;
  });

export const assignTitleEvidenceReviewer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    reviewerUserId: z.string().min(1).max(128),
    reviewerRole: z.enum(REVIEW_ROLES),
    reason: z.string().trim().min(8).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const profile = await sql<{ internal_role: string | null; email_verified: boolean }>`
      select internal_role, email_verified from bridge_profiles where user_id = ${data.reviewerUserId} limit 1
    `;
    if (!profile[0]?.email_verified || profile[0].internal_role !== requiredProfileRole(data.reviewerRole)) {
      throw new Error("Reviewer profile does not have the required verified internal role");
    }
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    await sql.transaction(async (tx) => {
      const revoked = await tx<{ reviewer_user_id: string; reviewer_role: string }>`
        update bridge_title_legal_reviewer_assignments
        set status = 'REVOKED', revoked_at = now(), revoked_by = ${actor.userId},
          revoke_reason = 'Replaced by a new active assignment'
        where title_id = ${title.id} and reviewer_user_id = ${data.reviewerUserId}
          and reviewer_role = ${data.reviewerRole} and status = 'ACTIVE'
        returning reviewer_user_id, reviewer_role
      `;
      for (const previous of revoked) {
        await tx`
          insert into bridge_title_evidence_events
            (title_id, actor_user_id, event_type, event_data)
          values (${title.id}, ${actor.userId}, 'REVIEWER_REVOKED',
            jsonb_build_object('reviewerUserId', ${previous.reviewer_user_id}, 'reviewerRole', ${previous.reviewer_role}, 'reason', 'Replaced by a new active assignment'))
        `;
      }
      await tx`
        insert into bridge_title_legal_reviewer_assignments
          (title_id, reviewer_user_id, assigned_by, reason, status, assigned_at, reviewer_role)
        values (${title.id}, ${data.reviewerUserId}, ${actor.userId}, ${data.reason}, 'ACTIVE', now(), ${data.reviewerRole})
      `;
      await tx`
        insert into bridge_title_evidence_events
          (title_id, actor_user_id, event_type, event_data)
        values (${title.id}, ${actor.userId}, 'REVIEWER_ASSIGNED',
          jsonb_build_object('reviewerUserId', ${data.reviewerUserId}, 'reviewerRole', ${data.reviewerRole}, 'reason', ${data.reason}))
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title_evidence.reviewer_assigned",
        entityType: "bridge_title", entityId: title.id,
        metadata: { reviewerUserId: data.reviewerUserId, reviewerRole: data.reviewerRole },
      }, tx);
    });
    return { assigned: true };
  });

export const requestTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    requirementId: z.string().uuid(),
    fileName: z.string().min(1).max(180),
    fileSizeBytes: z.number().int().positive().max(MAX_FILE_BYTES),
    contentType: z.literal("application/pdf"),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await assertTitleOwner(actor, data.titleId);
    const sql = await getSql();
    const req = await sql<{ id: string; evidence_key: string; status: string; latest_document_id: string | null }>`
      select id, evidence_key, status, latest_document_id
      from bridge_title_evidence_requirements
      where id = ${data.requirementId}::uuid and title_id = ${title.id}
      limit 1
    `;
    const requirement = req[0];
    if (!requirement || !["MISSING", "REJECTED"].includes(requirement.status)) {
      throw new Error("Evidence requirement is not accepting a replacement upload");
    }
    const docId = randomUUID();
    const fileName = safeFileName(data.fileName);
    const key = `bridge/${title.ownerUserId}/${title.id}/evidence/${docId}/${fileName}`;
    const signed = await signUpload({ key, contentType: "application/pdf", expiresIn: 900 });
    const docType = mapDocumentType(requirement.evidence_key);
    await sql.transaction(async (tx) => {
      const locked = await tx<{ status: string; latest_document_id: string | null }>`
        select status, latest_document_id from bridge_title_evidence_requirements
        where id = ${requirement.id}::uuid and title_id = ${title.id} for update
      `;
      if (!locked[0] || !["MISSING", "REJECTED"].includes(locked[0].status)) {
        throw new Error("Evidence requirement changed; refresh and retry");
      }
      if (locked[0].latest_document_id) {
        await tx`
          update bridge_creator_documents set status = 'REVOKED', revoked_at = now(), updated_at = now()
          where id = ${locked[0].latest_document_id} and status = 'PENDING_UPLOAD'
        `;
      }
      await tx`
        insert into bridge_creator_documents
          (id, owner_user_id, owner_account_type, owner_organization_id, document_type,
           file_name, content_type, byte_size, storage_key, status, created_by, updated_at)
        values (${docId}, ${actor.userId}, ${actor.accountType}, ${title.ownerOrganizationId ?? null},
          ${docType.documentType}, ${fileName}, 'application/pdf', ${data.fileSizeBytes},
          ${key}, 'PENDING_UPLOAD', ${actor.userId}, now())
      `;
      await tx`
        insert into bridge_title_document_links(id, title_id, document_id, evidence_type, linked_by)
        values (${randomUUID()}, ${title.id}, ${docId}, ${docType.linkType}, ${actor.userId})
        on conflict (title_id, document_id, evidence_type) do nothing
      `;
      await tx`
        update bridge_title_evidence_requirements
        set latest_document_id = ${docId}, updated_by = ${actor.userId}, updated_at = now()
        where id = ${requirement.id}::uuid
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title_evidence.upload_requested",
        entityType: "bridge_creator_document", entityId: docId,
        metadata: { titleId: title.id, requirementId: requirement.id, expectedBytes: data.fileSizeBytes },
      }, tx);
    });
    return { documentId: docId, uploadUrl: signed.url, method: signed.method, expiresInSeconds: 900 };
  });

export const finalizeTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    requirementId: z.string().uuid(),
    documentId: z.string().uuid(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await assertTitleOwner(actor, data.titleId);
    const sql = await getSql();
    const rows = await sql<{
      storage_key: string; byte_size: number; status: string; created_by: string;
      latest_document_id: string | null; requirement_status: string;
    }>`
      select d.storage_key, d.byte_size, d.status, d.created_by,
        r.latest_document_id, r.status as requirement_status
      from bridge_creator_documents d
      join bridge_title_document_links l on l.document_id = d.id and l.title_id = ${title.id}
      join bridge_title_evidence_requirements r on r.id = ${data.requirementId}::uuid
        and r.title_id = l.title_id
      where d.id = ${data.documentId} and r.latest_document_id = d.id
      limit 1
    `;
    const doc = rows[0];
    if (!doc || doc.created_by !== actor.userId || doc.status !== "PENDING_UPLOAD") {
      throw new Error("Pending evidence upload not found for this owner and title");
    }
    if (!["MISSING", "REJECTED"].includes(doc.requirement_status)) {
      throw new Error("Evidence requirement is not awaiting a new submission");
    }
    const object = await verifyObject(doc.storage_key, "application/pdf");
    if (object.byteSize !== Number(doc.byte_size) || !object.etag) {
      throw new Error("Uploaded evidence size or ETag does not match the declared PDF");
    }
    const sourceCheck = await verifyObjectSha256(doc.storage_key, data.sha256, Number(doc.byte_size), undefined, "%PDF-");
    if (!sourceCheck.verified) throw new Error("Uploaded evidence checksum verification failed");
    const sealedKey = `${doc.storage_key}.verified/${data.documentId}`;
    const sealed = await sealVerifiedObject(doc.storage_key, sealedKey, object.etag);
    const sealedCheck = await verifyObjectSha256(sealedKey, data.sha256, Number(doc.byte_size), undefined, "%PDF-");
    if (sealed.byteSize !== Number(doc.byte_size) || !sealedCheck.verified) {
      throw new Error("Sealed evidence copy failed checksum verification");
    }
    await sql.transaction(async (tx) => {
      const locked = await tx<{ latest_document_id: string | null; status: string }>`
        select latest_document_id, status from bridge_title_evidence_requirements
        where id = ${data.requirementId}::uuid and title_id = ${title.id} for update
      `;
      if (!locked[0] || locked[0].latest_document_id !== data.documentId || !["MISSING", "REJECTED"].includes(locked[0].status)) {
        throw new Error("Evidence requirement changed during upload verification");
      }
      await tx`
        update bridge_creator_documents
        set storage_key = ${sealedKey}, status = 'VERIFIED', checksum_sha256 = ${data.sha256},
          verified_at = now(), updated_at = now()
        where id = ${data.documentId} and created_by = ${actor.userId} and status = 'PENDING_UPLOAD'
      `;
      await tx`
        update bridge_title_evidence_requirements
        set status = 'RECEIVED', updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.requirementId}::uuid
      `;
      await tx`
        insert into bridge_title_evidence_events
          (title_id, requirement_id, document_id, actor_user_id, event_type, event_data)
        values (${title.id}, ${data.requirementId}::uuid, ${data.documentId}, ${actor.userId}, 'DOCUMENT_RECEIVED',
          jsonb_build_object('sha256', ${data.sha256}, 'bytes', ${doc.byte_size}))
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title_evidence.document_received",
        entityType: "bridge_creator_document", entityId: data.documentId,
        metadata: { titleId: title.id, requirementId: data.requirementId, sha256: data.sha256 },
      }, tx);
    });
    try { await deleteObject(doc.storage_key); } catch (error) {
      console.warn("[title-evidence] unsealed source object cleanup deferred", { documentId: data.documentId, errorType: error instanceof Error ? error.name : "unknown" });
    }
    return { received: true, status: "RECEIVED", sha256: data.sha256 };
  });

export const decideTitleEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    requirementId: z.string().uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    note: z.string().trim().min(8).max(2000),
    ownerCorrectionNote: z.string().trim().max(1000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole) throw new Error("Assigned internal reviewer required");
    if (data.decision === "REJECTED" && (data.ownerCorrectionNote ?? "").trim().length < 8) {
      throw new Error("Provide owner-safe correction instructions when rejecting evidence");
    }
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; reviewer_role: TitleEvidenceReviewRole; status: string;
        latest_document_id: string | null; owner_user_id: string; uploaded_by: string | null;
        owner_organization_id: string | null; reviewer_organization_id: string | null;
        grant_author_id: string | null;
      }>`
        select r.id, r.reviewer_role, r.status, r.latest_document_id,
          t.owner_user_id, t.owner_organization_id, d.created_by as uploaded_by,
          reviewer.organization_id as reviewer_organization_id,
          rights_grant.created_by as grant_author_id
        from bridge_title_evidence_requirements r
        join bridge_titles t on t.id = r.title_id
        left join bridge_creator_documents d on d.id = r.latest_document_id
        left join bridge_profiles reviewer on reviewer.user_id = ${actor.userId}
        left join bridge_rights_grants rights_grant on rights_grant.id = (
          select g.id from bridge_rights_grants g
          where g.title_id = t.id order by g.created_at desc limit 1
        )
        where r.id = ${data.requirementId}::uuid and r.title_id = ${data.titleId}
        for update of r
      `;
      const row = rows[0];
      if (!row || row.status !== "RECEIVED" || !row.latest_document_id || !row.uploaded_by) {
        throw new Error("Evidence is not awaiting independent review");
      }
      const assigned = await tx<{ active: boolean }>`
        select exists (
          select 1 from bridge_title_legal_reviewer_assignments
          where title_id = ${data.titleId} and reviewer_user_id = ${actor.userId}
            and reviewer_role = ${row.reviewer_role} and status = 'ACTIVE'
        ) as active
      `;
      if (!canReviewTitleEvidence({
        actor,
        reviewerRole: row.reviewer_role,
        assigned: Boolean(assigned[0]?.active),
        ownerUserId: row.owner_user_id,
        uploadedBy: row.uploaded_by,
        ownerOrganizationId: row.owner_organization_id,
        reviewerOrganizationId: row.reviewer_organization_id,
        organizationConflictChecked:
          row.reviewer_organization_id !== undefined &&
          (row.owner_organization_id === null || row.reviewer_organization_id !== null),
      })) {
        throw new Error("Reviewer is not independently authorized for this title and evidence discipline");
      }
      if (row.grant_author_id === actor.userId) {
        throw new Error("The rights-grant author cannot review evidence for that grant");
      }
      const decision = data.decision === "VERIFIED" ? "ACCEPTED_AS_EVIDENCE" : "REQUEST_CHANGES";
      await tx`
        insert into bridge_legal_evidence_reviews
          (title_id, source_kind, document_id, decision, reason, reviewer_user_id, reviewer_role, reviewed_at)
        values (${data.titleId}, 'creator_document', ${row.latest_document_id},
          ${decision}, ${data.note}, ${actor.userId}, ${row.reviewer_role}, now())
      `;
      await tx`
        update bridge_title_evidence_requirements
        set status = ${data.decision},
          owner_correction_note = ${data.decision === "REJECTED" ? data.ownerCorrectionNote ?? null : null},
          updated_by = ${actor.userId}, updated_at = now()
        where id = ${row.id}::uuid
      `;
      await tx`
        insert into bridge_title_evidence_events
          (title_id, requirement_id, document_id, actor_user_id, event_type, event_data)
        values (${data.titleId}, ${row.id}::uuid, ${row.latest_document_id}, ${actor.userId},
          ${data.decision === "VERIFIED" ? "DOCUMENT_VERIFIED" : "DOCUMENT_REJECTED"},
          jsonb_build_object('reviewerRole', ${row.reviewer_role}, 'decision', ${decision}, 'note', ${data.note}, 'ownerCorrectionNote', ${data.ownerCorrectionNote ?? null}))
      `;
      await writeAudit({
        actorUserId: actor.userId, action: `title_evidence.${data.decision.toLowerCase()}`,
        entityType: "bridge_creator_document", entityId: row.latest_document_id,
        metadata: { titleId: data.titleId, requirementId: row.id, reviewerRole: row.reviewer_role },
      }, tx);
    });
    return { decision: data.decision };
  });

export const getTitleEvidenceDownloadUrl = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), documentId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{ storage_key: string; reviewer_role: TitleEvidenceReviewRole; status: string }>`
      select d.storage_key, r.reviewer_role, r.status
      from bridge_creator_documents d
      join bridge_title_document_links l on l.document_id = d.id and l.title_id = ${data.titleId}
      join bridge_title_evidence_requirements r on r.latest_document_id = d.id and r.title_id = l.title_id
      where d.id = ${data.documentId} and r.title_id = ${data.titleId}
      limit 1
    `;
    const doc = rows[0];
    if (!doc || doc.status === "MISSING") throw new Error("Evidence document not found");
    {
      if (!actor.internalRole) throw new Error("Owner, Buyer and Investor accounts cannot download submitted legal evidence");
      const assigned = await sql<{ active: boolean }>`
        select exists (
          select 1 from bridge_title_legal_reviewer_assignments
          where title_id = ${data.titleId} and reviewer_user_id = ${actor.userId}
            and reviewer_role = ${doc.reviewer_role} and status = 'ACTIVE'
        ) as active
      `;
      if (!canInspectTitleEvidence({ actor, reviewerRole: doc.reviewer_role, assigned: Boolean(assigned[0]?.active) })) {
        throw new Error("No active reviewer assignment for this title and evidence discipline");
      }
    }
    const signed = await signDownload({ key: doc.storage_key, expiresIn: 60 });
    await writeAudit({
      actorUserId: actor.userId, action: "title_evidence.document_download_signed",
      entityType: "bridge_creator_document", entityId: data.documentId,
      metadata: { titleId: data.titleId, expiresInSeconds: 60 },
    });
    return { signedUrl: signed.url, expiresInSeconds: 60 };
  });

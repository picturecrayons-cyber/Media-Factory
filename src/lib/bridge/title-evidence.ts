import { createServerFn } from "@tanstack/react-start";
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "./env";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canMutateTitle } from "./rbac";
import { writeAudit } from "./audit";
import { canInspectTitleEvidence, canReviewTitleEvidence, requiredProfileRole } from "./title-evidence-policy";

const BUCKET = "bridge-legal-evidence";
const MAX_BYTES = 20 * 1024 * 1024;
const ROLES = ["LEGAL", "RIGHTS", "QC", "DISTRIBUTION"] as const;
type ReviewRole = (typeof ROLES)[number];

const TEMPLATES: Record<string, Array<{ key: string; label: string; role: ReviewRole }>> = {
  jananam: [
    ["FIRST_PARTY_OWNERSHIP_DECLARATION", "First-party ownership declaration", "LEGAL"],
    ["PRODUCER_BANNER_PROOF", "Producer and banner proof", "LEGAL"],
    ["COPYRIGHT_OWNERSHIP", "Copyright ownership proof", "LEGAL"],
    ["CURRENT_RIGHTS_HOLDER", "Current rights holder declaration", "LEGAL"],
    ["AUTHORIZED_SIGNATORY", "Authorized signatory proof", "LEGAL"],
    ["SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", "Signed rights / distribution agreement", "LEGAL"],
    ["WORLDWIDE_MALAYALAM_TVOD_SCOPE", "Worldwide Malayalam TVOD scope", "RIGHTS"],
    ["RIGHTS_DATES", "Rights start and end dates", "RIGHTS"],
    ["RIGHTS_RESTRICTIONS", "Rights restrictions and exclusions", "RIGHTS"],
    ["MASTER_ASSET_VERSION", "Current master asset-version reference", "QC"],
    ["ARTWORK_ASSET_VERSION", "Current poster and artwork version reference", "QC"],
    ["OTT_PACKAGING_METADATA", "OTT packaging and metadata", "DISTRIBUTION"],
    ["DELIVERY_STORAGE_EVIDENCE", "Delivery and storage evidence", "DISTRIBUTION"],
  ],
  pranayam: [
    ["FIRST_PARTY_OWNERSHIP_DECLARATION", "First-party ownership declaration", "LEGAL"],
    ["ORIGINAL_FILM_OWNERSHIP", "Original film ownership evidence", "LEGAL"],
    ["TELUGU_DUBBING_RIGHTS", "Telugu dubbing rights authorization", "LEGAL"],
    ["PRODUCER_BANNER_PROOF", "Producer and banner proof", "LEGAL"],
    ["COPYRIGHT_OWNERSHIP", "Copyright owner declaration", "LEGAL"],
    ["AUTHORIZED_SIGNATORY", "Authorized signatory proof", "LEGAL"],
    ["SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", "Signed rights / distribution agreement", "LEGAL"],
    ["WORLDWIDE_TELUGU_TVOD_SCOPE", "Worldwide Telugu TVOD authorization", "RIGHTS"],
    ["RIGHTS_DATES", "Rights start and end dates", "RIGHTS"],
    ["RIGHTS_RESTRICTIONS", "Rights restrictions and exclusions", "RIGHTS"],
    ["TELUGU_MASTER_ARTWORK_VERSIONS", "Telugu master and artwork version references", "QC"],
    ["OTT_PACKAGING_METADATA", "OTT packaging and metadata", "DISTRIBUTION"],
    ["DELIVERY_STORAGE_EVIDENCE", "Delivery and storage evidence", "DISTRIBUTION"],
  ],
  malayalakkara: [
    ["THIRD_PARTY_OWNERSHIP_CLAIM", "K. M. Mathew / New Darsan ownership claim", "LEGAL"],
    ["ORIGINAL_OWNERSHIP_CHAIN", "Original ownership chain", "LEGAL"],
    ["SIGNED_RIGHTS_DISTRIBUTION_AGREEMENT", "Signed rights / distribution agreement", "LEGAL"],
    ["COPYRIGHT_OWNERSHIP", "Copyright owner declaration", "LEGAL"],
    ["CURRENT_RIGHTS_HOLDER", "Current rights holder declaration", "LEGAL"],
    ["AUTHORIZED_SIGNATORY", "Authorized signatory proof", "LEGAL"],
    ["CRAYONS_DISTRIBUTION_AUTHORITY", "Crayons Pictures distribution authority", "LEGAL"],
    ["WORLDWIDE_TVOD_SCOPE", "Worldwide TVOD authorization", "RIGHTS"],
    ["RIGHTS_DATES", "Rights start and end dates", "RIGHTS"],
    ["RIGHTS_RESTRICTIONS", "Rights restrictions and exclusions", "RIGHTS"],
    ["MASTER_ASSET_VERSION", "Current master asset-version reference", "QC"],
    ["ARTWORK_ASSET_VERSION", "Current poster and artwork version reference", "QC"],
    ["OTT_PACKAGING_METADATA", "OTT packaging and metadata", "DISTRIBUTION"],
    ["DELIVERY_STORAGE_EVIDENCE", "Delivery and storage evidence", "DISTRIBUTION"],
  ],
};

function getStorageAdmin() {
  const url = bridgeEnv.supabaseUrl();
  const key = bridgeEnv.supabaseService();
  if (!url || !key) throw new Error("Evidence storage is not configured");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function assertOwner(actor: Awaited<ReturnType<typeof requireVerifiedActor>>, titleId: string) {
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
    const rows = await sql<{ active: boolean }>`
      select exists (
        select 1 from bridge_organization_memberships
        where organization_id = ${title.ownerOrganizationId}
          and user_id = ${actor.userId}
          and status = 'active'
      ) as active
    `;
    if (!rows[0]?.active) throw new Error("Active Studio organization membership required");
  } else if (title.ownerUserId !== actor.userId) {
    throw new Error("Only the verified title owner can submit evidence");
  }
  return title;
}

function assertAdmin(actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin approval required");
}
function reviewerProfileRole(role: ReviewRole): string {
  return requiredProfileRole(role);
}
function assertReviewerRole(actor: Awaited<ReturnType<typeof requireVerifiedActor>>, role: ReviewRole) {
  if (actor.internalRole !== reviewerProfileRole(role)) {
    throw new Error(`An assigned ${role} reviewer with the matching internal role is required`);
  }
}

export const initializeTitleEvidenceChecklist = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertAdmin(actor);
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    const slug = title.slug.toLowerCase();
    const templateKey = Object.keys(TEMPLATES).find((key) => slug.includes(key));
    if (!templateKey) throw new Error("No approved evidence checklist exists for this title");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      for (const [key, label, role] of TEMPLATES[templateKey]) {
        const rows = await tx<{ id: string }>`
          insert into bridge_title_evidence_requirements(title_id, evidence_key, label, reviewer_role)
          values (${title.id}, ${key}, ${label}, ${role})
          on conflict (title_id, evidence_key) do nothing
          returning id
        `;
        if (rows[0]) {
          await tx`
            insert into bridge_title_evidence_events(title_id, requirement_id, actor_user_id, event_type, event_data)
            values (${title.id}, ${rows[0].id}::uuid, ${actor.userId}, 'REQUIREMENT_CREATED',
              jsonb_build_object('evidenceKey', ${key}, 'reviewerRole', ${role}))
          `;
        }
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: "title_evidence.checklist_initialized",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { template: templateKey, requirementCount: TEMPLATES[templateKey].length },
      }, tx);
    });
    return { titleId: title.id, requirementsCreated: TEMPLATES[templateKey].length };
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
    const adminView = actor.internalRole === "admin" || actor.internalRole === "super_admin";
    const sql = await getSql();
    if (ownerView) {
      await assertOwner(actor, title.id);
      // Owners see only checklist status. Document metadata, names, paths and
      // signed download URLs are deliberately never returned to owner accounts.
      return sql`
        select id, evidence_key as "evidenceKey", label, reviewer_role as "reviewerRole",
          status, updated_at as "updatedAt"
        from bridge_title_evidence_requirements
        where title_id = ${title.id}
        order by reviewer_role, evidence_key
      `;
    }
    if (adminView) {
      return sql`
        select r.id, r.evidence_key as "evidenceKey", r.label, r.reviewer_role as "reviewerRole",
          r.status, r.updated_at as "updatedAt",
          d.id as "documentId", d.original_file_name as "fileName", d.file_size_bytes as "fileSizeBytes",
          d.sha256_hex as "sha256", d.uploaded_by as "uploadedBy", d.created_at as "receivedAt"
        from bridge_title_evidence_requirements r
        left join bridge_title_evidence_documents d on d.id = r.latest_document_id
        where r.title_id = ${title.id}
        order by r.reviewer_role, r.evidence_key
      `;
    }
    if (!actor.internalRole) throw new Error("Forbidden");
    const rows = await sql`
      select r.id, r.evidence_key as "evidenceKey", r.label, r.reviewer_role as "reviewerRole",
        r.status, r.updated_at as "updatedAt",
        d.id as "documentId", d.original_file_name as "fileName", d.file_size_bytes as "fileSizeBytes",
        d.sha256_hex as "sha256", d.uploaded_by as "uploadedBy", d.created_at as "receivedAt"
      from bridge_title_evidence_requirements r
      join bridge_title_evidence_reviewer_assignments a
        on a.title_id = r.title_id and a.reviewer_role = r.reviewer_role
        and a.reviewer_user_id = ${actor.userId} and a.revoked_at is null
      left join bridge_title_evidence_documents d on d.id = r.latest_document_id
      where r.title_id = ${title.id}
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
    reviewerRole: z.enum(ROLES),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertAdmin(actor);
    const sql = await getSql();
    const reviewer = await sql<{ internal_role: string | null; email_verified: boolean }>`
      select internal_role, email_verified from bridge_profiles where user_id = ${data.reviewerUserId} limit 1
    `;
    if (!reviewer[0]?.email_verified || reviewer[0].internal_role !== reviewerProfileRole(data.reviewerRole)) {
      throw new Error("Reviewer profile does not have the required verified internal role");
    }
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Title not found");
    await sql.transaction(async (tx) => {
      await tx`
        update bridge_title_evidence_reviewer_assignments
        set revoked_at = now()
        where title_id = ${title.id} and reviewer_user_id = ${data.reviewerUserId}
          and reviewer_role = ${data.reviewerRole} and revoked_at is null
      `;
      await tx`
        insert into bridge_title_evidence_reviewer_assignments
          (title_id, reviewer_user_id, reviewer_role, assigned_by)
        values (${title.id}, ${data.reviewerUserId}, ${data.reviewerRole}, ${actor.userId})
      `;
      await tx`
        insert into bridge_title_evidence_events(title_id, actor_user_id, event_type, event_data)
        values (${title.id}, ${actor.userId}, 'REVIEW_ASSIGNED',
          jsonb_build_object('reviewerUserId', ${data.reviewerUserId}, 'reviewerRole', ${data.reviewerRole}))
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
    fileSizeBytes: z.number().int().positive().max(MAX_BYTES),
    contentType: z.literal("application/pdf"),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await assertOwner(actor, data.titleId);
    const sql = await getSql();
    const rows = await sql<{ id: string; status: string }>`
      select id, status from bridge_title_evidence_requirements
      where id = ${data.requirementId}::uuid and title_id = ${title.id}
      limit 1
    `;
    const requirement = rows[0];
    if (!requirement || !["MISSING", "REJECTED"].includes(requirement.status)) {
      throw new Error("Evidence requirement is not accepting a replacement upload");
    }
    const documentId = randomUUID();
    const path = `${title.id}/${requirement.id}/${documentId}.pdf`;
    const { data: signed, error } = await getStorageAdmin().storage.from(BUCKET).createSignedUploadUrl(path, { upsert: false });
    if (error || !signed?.token) throw new Error("Could not create a secure evidence upload URL");
    return { documentId, path, token: signed.token, bucket: BUCKET, expiresInSeconds: 7200 };
  });

export const finalizeTitleEvidenceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    requirementId: z.string().uuid(),
    documentId: z.string().uuid(),
    path: z.string().min(10).max(500),
    fileName: z.string().min(1).max(180),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const title = await assertOwner(actor, data.titleId);
    const expectedPath = `${title.id}/${data.requirementId}/${data.documentId}.pdf`;
    if (data.path !== expectedPath) throw new Error("Evidence object path mismatch");
    const storage = getStorageAdmin().storage.from(BUCKET);
    const { data: blob, error } = await storage.download(data.path);
    if (error || !blob) throw new Error("Uploaded evidence object is not available");
    if (blob.size < 8 || blob.size > MAX_BYTES) throw new Error("Evidence PDF size is outside the permitted limit");
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("Uploaded file is not a valid PDF");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const req = await tx<{ id: string; status: string }>`
        select id, status from bridge_title_evidence_requirements
        where id = ${data.requirementId}::uuid and title_id = ${title.id} for update
      `;
      if (!req[0] || !["MISSING", "REJECTED"].includes(req[0].status)) throw new Error("Requirement changed during upload");
      await tx`
        insert into bridge_title_evidence_documents
          (id, title_id, requirement_id, uploaded_by, storage_path, original_file_name,
           content_type, file_size_bytes, sha256_hex)
        values (${data.documentId}::uuid, ${title.id}, ${data.requirementId}::uuid, ${actor.userId},
          ${data.path}, ${data.fileName}, 'application/pdf', ${bytes.length}, ${sha256})
      `;
      await tx`
        update bridge_title_evidence_requirements
        set status = 'RECEIVED', latest_document_id = ${data.documentId}::uuid,
          updated_by = ${actor.userId}, updated_at = now()
        where id = ${data.requirementId}::uuid
      `;
      await tx`
        insert into bridge_title_evidence_events
          (title_id, requirement_id, document_id, actor_user_id, event_type, event_data)
        values (${title.id}, ${data.requirementId}::uuid, ${data.documentId}::uuid,
          ${actor.userId}, 'DOCUMENT_RECEIVED',
          jsonb_build_object('fileName', ${data.fileName}, 'bytes', ${bytes.length}, 'sha256', ${sha256}))
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "title_evidence.document_received",
        entityType: "bridge_title_evidence_document", entityId: data.documentId,
        metadata: { titleId: title.id, requirementId: data.requirementId, sha256 },
      }, tx);
    });
    return { received: true, status: "RECEIVED", sha256 };
  });

export const decideTitleEvidence = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    requirementId: z.string().uuid(),
    decision: z.enum(["VERIFIED", "REJECTED"]),
    note: z.string().trim().min(3).max(4000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!actor.internalRole) throw new Error("Assigned internal reviewer required");
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; reviewer_role: ReviewRole; status: string; latest_document_id: string | null;
        uploaded_by: string | null; owner_user_id: string;
      }>`
        select r.id, r.reviewer_role, r.status, r.latest_document_id,
          d.uploaded_by, t.owner_user_id
        from bridge_title_evidence_requirements r
        join bridge_titles t on t.id = r.title_id
        left join bridge_title_evidence_documents d on d.id = r.latest_document_id
        where r.id = ${data.requirementId}::uuid and r.title_id = ${data.titleId}
        for update of r
      `;
      const row = rows[0];
      if (!row || row.status !== "RECEIVED" || !row.latest_document_id) throw new Error("Evidence is not awaiting review");
      assertReviewerRole(actor, row.reviewer_role);
      if (row.owner_user_id === actor.userId || row.uploaded_by === actor.userId) {
        throw new Error("Evidence author cannot review or approve their own evidence");
      }
      const assignment = await tx<{ active: boolean }>`
        select exists (
          select 1 from bridge_title_evidence_reviewer_assignments
          where title_id = ${data.titleId} and reviewer_user_id = ${actor.userId}
            and reviewer_role = ${row.reviewer_role} and revoked_at is null
        ) as active
      `;
      if (!canReviewTitleEvidence({ actor, reviewerRole: row.reviewer_role, assigned: Boolean(assignment[0]?.active), ownerUserId: row.owner_user_id, uploadedBy: row.uploaded_by ?? "" })) {
        throw new Error("Reviewer is not independently authorized for this title and evidence discipline");
      }
      await tx`
        insert into bridge_title_evidence_reviews
          (title_id, requirement_id, document_id, reviewer_user_id, reviewer_role, decision, note)
        values (${data.titleId}, ${row.id}::uuid, ${row.latest_document_id}::uuid,
          ${actor.userId}, ${row.reviewer_role}, ${data.decision}, ${data.note})
      `;
      await tx`
        update bridge_title_evidence_requirements
        set status = ${data.decision}, updated_by = ${actor.userId}, updated_at = now()
        where id = ${row.id}::uuid
      `;
      await tx`
        insert into bridge_title_evidence_events
          (title_id, requirement_id, document_id, actor_user_id, event_type, event_data)
        values (${data.titleId}, ${row.id}::uuid, ${row.latest_document_id}::uuid,
          ${actor.userId}, ${data.decision === "VERIFIED" ? "DOCUMENT_VERIFIED" : "DOCUMENT_REJECTED"},
          jsonb_build_object('reviewerRole', ${row.reviewer_role}, 'note', ${data.note}))
      `;
      await writeAudit({
        actorUserId: actor.userId, action: `title_evidence.${data.decision.toLowerCase()}`,
        entityType: "bridge_title_evidence_document", entityId: row.latest_document_id,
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
    const adminView = actor.internalRole === "admin" || actor.internalRole === "super_admin";
    const sql = await getSql();
    const docs = await sql<{ storage_path: string; reviewer_role: ReviewRole }>`
      select d.storage_path, r.reviewer_role
      from bridge_title_evidence_documents d
      join bridge_title_evidence_requirements r on r.id = d.requirement_id
      where d.id = ${data.documentId}::uuid and d.title_id = ${data.titleId}
      limit 1
    `;
    const doc = docs[0];
    if (!doc) throw new Error("Evidence document not found");
    if (!adminView) {
      if (!actor.internalRole) throw new Error("Evidence documents are not downloadable by owner, buyer or investor accounts");
      const assigned = await sql<{ active: boolean }>`
        select exists (
          select 1 from bridge_title_evidence_reviewer_assignments
          where title_id = ${data.titleId} and reviewer_user_id = ${actor.userId}
            and reviewer_role = ${doc.reviewer_role} and revoked_at is null
        ) as active
      `;
      if (!canInspectTitleEvidence({ actor, reviewerRole: doc.reviewer_role, assigned: Boolean(assigned[0]?.active) })) {
        throw new Error("No active reviewer assignment for this title and evidence discipline");
      }
    }
    const { data: signed, error } = await getStorageAdmin().storage.from(BUCKET).createSignedUrl(doc.storage_path, 60, { download: true });
    if (error || !signed?.signedUrl) throw new Error("Could not create evidence download URL");
    await writeAudit({
      actorUserId: actor.userId, action: "title_evidence.document_download_signed",
      entityType: "bridge_title_evidence_document", entityId: data.documentId,
      metadata: { titleId: data.titleId, expiresInSeconds: 60 },
    });
    return { signedUrl: signed.signedUrl, expiresInSeconds: 60 };
  });

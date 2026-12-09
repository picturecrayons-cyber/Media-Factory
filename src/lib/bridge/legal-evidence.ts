import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";

async function conflictScopedActor(sql: Sql, actor: Awaited<ReturnType<typeof requireVerifiedActor>>) {
  const rows = await sql<{ organization_id: string | null }>`
    select organization_id::text as organization_id from bridge_profiles where user_id = ${actor.userId} limit 1
  `;
  return { ...actor, organizationId: rows[0]?.organization_id ?? actor.organizationId ?? null };
}
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import {
  canAssignLegalReviewer,
  canReviewLegalEvidence,
  hasLegalEvidenceConflict,
} from "./legal-evidence-policy";

const assignmentInput = z.object({
  titleId: z.string().min(8).max(128),
  reviewerUserId: z.string().min(1).max(128),
  reason: z.string().trim().min(8).max(1000),
});

export const assignLegalReviewerToTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(assignmentInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.approve");
    const sql = await getSql();
    const conflictActor = await conflictScopedActor(sql, actor);
    const titles = await sql<{
      id: string;
      owner_user_id: string;
      owner_organization_id: string | null;
    }>`
      select id, owner_user_id, owner_organization_id
      from bridge_titles where id = ${data.titleId} limit 1
    `;
    const title = titles[0];
    if (!title) throw new Error("Title not found");

    const reviewers = await sql<{
      user_id: string;
      email_verified: boolean;
      internal_role: string | null;
      organization_id: string | null;
    }>`
      select user_id, email_verified, internal_role, organization_id
      from bridge_profiles where user_id = ${data.reviewerUserId} limit 1
    `;
    const reviewer = reviewers[0];
    if (!reviewer) throw new Error("Reviewer identity not found");

    if (!canAssignLegalReviewer(
      conflictActor,
      { ownerUserId: title.owner_user_id, ownerOrganizationId: title.owner_organization_id },
      {
        userId: reviewer.user_id,
        emailVerified: reviewer.email_verified,
        internalRole: reviewer.internal_role as typeof actor.internalRole,
        organizationId: reviewer.organization_id,
      },
    )) {
      throw new Error("Forbidden: a conflict-free Super Admin must assign a verified, independent Legal Reviewer");
    }

    const assignmentId = await sql.transaction(async tx => {
      const active = await tx<{ id: string }>`
        select id from bridge_legal_title_assignments
        where title_id = ${title.id} and status = 'ACTIVE' limit 1
      `;
      if (active[0]) throw new Error("An active Legal Reviewer is already assigned; revoke it before reassignment");
      const inserted = await tx<{ id: string }>`
        insert into bridge_legal_title_assignments
          (title_id, reviewer_user_id, assigned_by, status, assignment_reason)
        values
          (${title.id}, ${reviewer.user_id}, ${actor.userId}, 'ACTIVE', ${data.reason})
        returning id
      `;
      const id = inserted[0]?.id;
      if (!id) throw new Error("Legal Reviewer assignment was not persisted");
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal_reviewer.title_assigned",
        entityType: "bridge_legal_title_assignment",
        entityId: id,
        metadata: { titleId: title.id, reviewerUserId: reviewer.user_id, reason: data.reason },
      }, tx);
      return id;
    });
    return { assignmentId, titleId: title.id, reviewerUserId: reviewer.user_id, status: "ACTIVE" as const };
  });

export const revokeLegalReviewerAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ assignmentId: z.string().uuid(), reason: z.string().trim().min(8).max(1000) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    assertPermission(actor, "title.approve");
    const sql = await getSql();
    const conflictActor = await conflictScopedActor(sql, actor);
    const rows = await sql<{ id: string; title_id: string; owner_user_id: string; owner_organization_id: string | null }>`
      select a.id, a.title_id, t.owner_user_id, t.owner_organization_id
      from bridge_legal_title_assignments a
      join bridge_titles t on t.id = a.title_id
      where a.id = ${data.assignmentId} and a.status = 'ACTIVE'
      limit 1
    `;
    const assignment = rows[0];
    if (!assignment) throw new Error("Active assignment not found");
    if (hasLegalEvidenceConflict(conflictActor, {
      ownerUserId: assignment.owner_user_id,
      ownerOrganizationId: assignment.owner_organization_id,
    })) throw new Error("Super Admin identity conflicts with this title");

    await sql.transaction(async tx => {
      await tx`
        update bridge_legal_title_assignments
        set status = 'REVOKED', revoked_at = now(), revoked_by = ${actor.userId}
        where id = ${assignment.id} and status = 'ACTIVE'
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal_reviewer.title_assignment_revoked",
        entityType: "bridge_legal_title_assignment",
        entityId: assignment.id,
        metadata: { titleId: assignment.title_id, reason: data.reason },
      }, tx);
    });
    return { assignmentId: assignment.id, status: "REVOKED" as const };
  });

export const listMyLegalEvidence = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Legal Reviewer access required");
    const sql = await getSql();
    const conflictActor = await conflictScopedActor(sql, actor);
    const rows = await sql<{
      assignment_id: string;
      title_id: string;
      title_name: string;
      owner_user_id: string;
      owner_organization_id: string | null;
      document_id: string;
      file_name: string;
      document_type: string;
      document_status: string;
      content_type: string;
      byte_size: number | null;
      verified_at: string | Date | null;
      revoked_at: string | Date | null;
      evidence_type: string;
      linked_at: string | Date;
    }>`
      select a.id as assignment_id, t.id as title_id, t.name as title_name,
        t.owner_user_id, t.owner_organization_id,
        d.id as document_id, d.file_name, d.document_type, d.status as document_status,
        d.content_type, d.byte_size, d.verified_at, d.revoked_at,
        l.evidence_type, l.created_at as linked_at
      from bridge_legal_title_assignments a
      join bridge_titles t on t.id = a.title_id
      join bridge_title_document_links l on l.title_id = t.id
      join bridge_creator_documents d on d.id = l.document_id
      where a.reviewer_user_id = ${actor.userId}
        and a.status = 'ACTIVE'
        and d.status = 'VERIFIED'
        and d.revoked_at is null
      order by a.created_at, l.created_at
    `;
    return {
      evidence: rows.filter(row => canReviewLegalEvidence(conflictActor, {
        ownerUserId: row.owner_user_id,
        ownerOrganizationId: row.owner_organization_id,
      }, true)).map(row => ({
        assignmentId: row.assignment_id,
        titleId: row.title_id,
        titleName: row.title_name,
        documentId: row.document_id,
        fileName: row.file_name,
        documentType: row.document_type,
        documentStatus: row.document_status,
        contentType: row.content_type,
        byteSize: row.byte_size === null ? null : Number(row.byte_size),
        verifiedAt: row.verified_at ? (row.verified_at instanceof Date ? row.verified_at.toISOString() : new Date(row.verified_at).toISOString()) : null,
        evidenceType: row.evidence_type,
        linkedAt: row.linked_at instanceof Date ? row.linked_at.toISOString() : new Date(row.linked_at).toISOString(),
      })),
    };
  });

export const recordLegalEvidenceReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(128),
    documentId: z.string().min(8).max(128),
    decision: z.enum(["ACCEPTED_AS_EVIDENCE", "REQUEST_CHANGES", "REJECTED_AS_EVIDENCE"]),
    reason: z.string().trim().min(8).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Legal Reviewer access required");
    const sql = await getSql();
    const conflictActor = await conflictScopedActor(sql, actor);
    const rows = await sql<{
      assignment_id: string;
      title_id: string;
      owner_user_id: string;
      owner_organization_id: string | null;
      document_id: string;
    }>`
      select a.id as assignment_id, t.id as title_id, t.owner_user_id,
        t.owner_organization_id, d.id as document_id
      from bridge_legal_title_assignments a
      join bridge_titles t on t.id = a.title_id
      join bridge_title_document_links l on l.title_id = t.id
      join bridge_creator_documents d on d.id = l.document_id
      where a.title_id = ${data.titleId}
        and a.reviewer_user_id = ${actor.userId}
        and a.status = 'ACTIVE'
        and d.id = ${data.documentId}
        and d.status = 'VERIFIED'
        and d.revoked_at is null
      limit 1
    `;
    const row = rows[0];
    if (!row || !canReviewLegalEvidence(conflictActor, {
      ownerUserId: row.owner_user_id,
      ownerOrganizationId: row.owner_organization_id,
    }, true)) throw new Error("Forbidden: no active conflict-free title assignment or verified linked document");

    const reviewId = await sql.transaction(async tx => {
      const inserted = await tx<{ id: string }>`
        insert into bridge_legal_evidence_reviews
          (title_id, source_kind, document_id, decision, reason, reviewer_user_id, assignment_id)
        values
          (${row.title_id}, 'creator_document', ${row.document_id}, ${data.decision},
           ${data.reason}, ${actor.userId}, ${row.assignment_id})
        returning id
      `;
      const id = inserted[0]?.id;
      if (!id) throw new Error("Legal evidence review was not persisted");
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal_evidence.review_recorded",
        entityType: "bridge_legal_evidence_review",
        entityId: id,
        metadata: { titleId: row.title_id, documentId: row.document_id, decision: data.decision, assignmentId: row.assignment_id },
      }, tx);
      return id;
    });
    // This records an evidence decision only. It deliberately does not approve
    // bridge_legal_cases, rights grants, title status, or Loop publication.
    return { reviewId, decision: data.decision, titleId: row.title_id };
  });


export const listLegalReviewerAssignments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.approve");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      reviewer_user_id: string;
      reviewer_email: string;
      reviewer_name: string;
      created_at: string | Date;
      assignment_reason: string;
    }>`
      select a.id, a.title_id, t.name as title_name, a.reviewer_user_id,
        p.email as reviewer_email, p.display_name as reviewer_name,
        a.created_at, a.assignment_reason
      from bridge_legal_title_assignments a
      join bridge_titles t on t.id = a.title_id
      join bridge_profiles p on p.user_id = a.reviewer_user_id
      where a.status = 'ACTIVE'
      order by a.created_at desc
    `;
    return {
      assignments: rows.map(row => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        reviewerUserId: row.reviewer_user_id,
        reviewerEmail: row.reviewer_email,
        reviewerName: row.reviewer_name,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        reason: row.assignment_reason,
      })),
    };
  });

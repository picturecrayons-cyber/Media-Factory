import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";

/** The reviewer must be a separate, verified Legal Reviewer identity assigned to this title. */
export async function assertActiveTitleLegalReviewerAssignment(
  tx: Sql,
  reviewerUserId: string,
  titleId: string,
) {
  const rows = await tx<{ id: string }>`
    select id
    from bridge_title_legal_reviewer_assignments
    where title_id = ${titleId}
      and reviewer_user_id = ${reviewerUserId}
      and status = 'ACTIVE'
      and revoked_at is null
    limit 1
    for share
  `;
  if (rows.length !== 1) {
    throw new Error("An active title-specific Legal Reviewer assignment is required");
  }
}

/** Super Admin may assign an existing verified Legal Reviewer; this never creates or upgrades an account. */
export const assignTitleLegalReviewer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    reviewerUserId: z.string().min(8),
    reason: z.string().trim().min(8).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin authorization required");
    if (actor.userId === data.reviewerUserId) throw new Error("Super Admin cannot assign their own identity as Legal Reviewer");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const reviewers = await tx<{ user_id: string }>`
        select user_id from bridge_profiles
        where user_id = ${data.reviewerUserId}
          and internal_role = 'legal_reviewer'
          and email_verified = true
        limit 1
        for share
      `;
      if (reviewers.length !== 1) {
        throw new Error("Target must already be a separate, email-verified Legal Reviewer; no account or role was created");
      }
      const titles = await tx<{ id: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null }>`
        select id, owner_user_id, owner_account_type, owner_organization_id
        from bridge_titles where id = ${data.titleId} limit 1 for share
      `;
      if (titles.length !== 1) throw new Error("Title not found");
      await assertNoTitleLegalReviewerConflict(tx, actor, {
        id: titles[0].id,
        ownerUserId: titles[0].owner_user_id,
        ownerAccountType: titles[0].owner_account_type,
        ownerOrganizationId: titles[0].owner_organization_id,
      });
      const existing = await tx<{ id: string }>`
        select id from bridge_title_legal_reviewer_assignments
        where title_id = ${data.titleId}
          and reviewer_user_id = ${data.reviewerUserId}
          and status = 'ACTIVE'
          and revoked_at is null
        limit 1
      `;
      if (existing.length) return { assignmentId: existing[0].id, alreadyAssigned: true };
      const inserted = await tx<{ id: string }>`
        insert into bridge_title_legal_reviewer_assignments
          (title_id, reviewer_user_id, assigned_by, reason, status)
        values (${data.titleId}, ${data.reviewerUserId}, ${actor.userId}, ${data.reason}, 'ACTIVE')
        returning id
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal_reviewer.title_assignment_created",
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { assignmentId: inserted[0].id, reviewerUserId: data.reviewerUserId, reason: data.reason },
      }, tx);
      return { assignmentId: inserted[0].id, alreadyAssigned: false };
    });
  });

export const revokeTitleLegalReviewerAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    assignmentId: z.string().uuid(),
    reason: z.string().trim().min(8).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin authorization required");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; title_id: string; reviewer_user_id: string }>`
        update bridge_title_legal_reviewer_assignments
        set status = 'REVOKED', revoked_at = now(), revoked_by = ${actor.userId}, revoke_reason = ${data.reason}
        where id = ${data.assignmentId} and status = 'ACTIVE' and revoked_at is null
        returning id, title_id, reviewer_user_id
      `;
      if (!rows.length) throw new Error("Active assignment not found");
      await writeAudit({
        actorUserId: actor.userId,
        action: "legal_reviewer.title_assignment_revoked",
        entityType: "bridge_title",
        entityId: rows[0].title_id,
        metadata: { assignmentId: rows[0].id, reviewerUserId: rows[0].reviewer_user_id, reason: data.reason },
      }, tx);
      return { revoked: true };
    });
  });

/** A Legal Reviewer must not inspect or decide evidence for a title they own or represent. */
export async function assertNoTitleLegalReviewerConflict(
  tx: Sql,
  actor: { userId: string; internalRole: string | null },
  title: { id: string; ownerUserId: string; ownerAccountType: string; ownerOrganizationId?: string | null },
) {
  if (actor.internalRole !== "legal_reviewer") return;
  if (title.ownerUserId === actor.userId) {
    throw new Error("Conflict of interest: a Legal Reviewer cannot review a title they own or represent");
  }
  if (title.ownerAccountType === "studio" && title.ownerOrganizationId) {
    const memberships = await tx<{ id: string }>`
      select id from bridge_organization_memberships
      where organization_id = ${title.ownerOrganizationId}
        and user_id = ${actor.userId}
        and status = 'active'
      limit 1
      for share
    `;
    if (memberships.length) {
      throw new Error("Conflict of interest: a Legal Reviewer cannot review a title they own or represent");
    }
  }
}

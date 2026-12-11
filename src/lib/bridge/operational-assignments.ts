import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

export type OperationalAssignmentRole = "TITLE_READER" | "TITLE_METADATA_EDITOR";

export async function getOperationalAssignmentRole(
  sql: Sql,
  titleId: string,
  userId: string,
): Promise<OperationalAssignmentRole | null> {
  const rows = await sql<{ assignment_role: OperationalAssignmentRole }>`
    select a.assignment_role
    from bridge_title_operational_assignments a
    join bridge_profiles p on p.user_id = a.assignee_user_id
    where a.title_id = ${titleId}
      and a.assignee_user_id = ${userId}
      and a.status = 'ACTIVE'
      and p.email_verified = true
      and p.internal_role is null
      and p.account_type in ('independent_creator', 'studio')
    limit 1
  `;
  return rows[0]?.assignment_role ?? null;
}

async function requireSuperAdmin(
  actor: Awaited<ReturnType<typeof requireVerifiedActor>>,
  action: "grant" | "revoke" | "list",
  entityId?: string,
) {
  if (actor.internalRole !== "super_admin") {
    await writeAudit({
      actorUserId: actor.userId,
      action: `title.operational_assignment.${action}_denied`,
      entityType: "bridge_title_operational_assignment",
      entityId: entityId ?? null,
      metadata: { reason: "super_admin_required" },
    });
    throw new Error("Super Admin access required");
  }
}

export const grantTitleOperationalAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(128),
    assigneeEmail: z.string().email().max(320),
    assignmentRole: z.enum(["TITLE_READER", "TITLE_METADATA_EDITOR"]).default("TITLE_METADATA_EDITOR"),
    reason: z.string().trim().min(3).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    await requireSuperAdmin(actor, "grant", data.titleId);
    const sql = await getSql();

    const [title] = await sql<{ id: string }>`
      select id from bridge_titles where id = ${data.titleId} limit 1
    `;
    if (!title) {
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.operational_assignment.grant_denied",
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { reason: "title_not_found" },
      });
      throw new Error("Title not found");
    }

    const [assignee] = await sql<{
      user_id: string;
      email: string;
      account_type: string;
      internal_role: string | null;
      email_verified: boolean;
    }>`
      select user_id, email, account_type, internal_role, email_verified
      from bridge_profiles where lower(email) = lower(${data.assigneeEmail}) limit 1
    `;
    if (
      !assignee ||
      !assignee.email_verified ||
      assignee.internal_role !== null ||
      !["independent_creator", "studio"].includes(assignee.account_type)
    ) {
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.operational_assignment.grant_denied",
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: {
          assigneeEmail: data.assigneeEmail,
          reason: "assignee_not_eligible",
        },
      });
      throw new Error("Assignee must be a verified Creator or Studio account with no internal role");
    }

    const assigneeUserId = assignee.user_id;

    return sql.transaction(async (tx) => {
      const [existing] = await tx<{
        id: string;
        assignment_role: OperationalAssignmentRole;
        reason: string;
      }>`
        select id, assignment_role, reason
        from bridge_title_operational_assignments
        where title_id = ${data.titleId}
          and assignee_user_id = ${assigneeUserId}
          and status = 'ACTIVE'
        for update
      `;
      let assignmentId: string;
      let action: string;
      if (existing) {
        assignmentId = existing.id;
        action = existing.assignment_role === data.assignmentRole
          ? "title.operational_assignment.confirmed"
          : "title.operational_assignment.changed";
        await tx`
          update bridge_title_operational_assignments
          set assignment_role = ${data.assignmentRole},
              reason = ${data.reason},
              updated_at = now()
          where id = ${existing.id}
        `;
      } else {
        const [created] = await tx<{ id: string }>`
          insert into bridge_title_operational_assignments
            (title_id, assignee_user_id, assignment_role, assigned_by, reason)
          values
            (${data.titleId}, ${assigneeUserId}, ${data.assignmentRole}, ${actor.userId}, ${data.reason})
          returning id
        `;
        assignmentId = created.id;
        action = "title.operational_assignment.granted";
      }
      await writeAudit({
        actorUserId: actor.userId,
        action,
        entityType: "bridge_title_operational_assignment",
        entityId: assignmentId,
        metadata: {
          titleId: data.titleId,
          assigneeUserId,
          assignmentRole: data.assignmentRole,
          previousAssignmentRole: existing?.assignment_role ?? null,
          previousReason: existing?.reason ?? null,
          reason: data.reason,
        },
      }, tx);
      return { assignmentId, titleId: data.titleId, assigneeUserId, assigneeEmail: assignee.email, assignmentRole: data.assignmentRole };
    });
  });

export const revokeTitleOperationalAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    assignmentId: z.string().uuid(),
    reason: z.string().trim().min(3).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    await requireSuperAdmin(actor, "revoke", data.assignmentId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [assignment] = await tx<{
        id: string;
        title_id: string;
        assignee_user_id: string;
        assignment_role: OperationalAssignmentRole;
        status: string;
      }>`
        select id, title_id, assignee_user_id, assignment_role, status
        from bridge_title_operational_assignments
        where id = ${data.assignmentId}
        for update
      `;
      if (!assignment) {
        await writeAudit({
          actorUserId: actor.userId,
          action: "title.operational_assignment.revoke_denied",
          entityType: "bridge_title_operational_assignment",
          entityId: data.assignmentId,
          metadata: { reason: "assignment_not_found" },
        }, tx);
        throw new Error("Assignment not found");
      }
      if (assignment.status !== "ACTIVE") {
        await writeAudit({
          actorUserId: actor.userId,
          action: "title.operational_assignment.revoke_denied",
          entityType: "bridge_title_operational_assignment",
          entityId: assignment.id,
          metadata: { titleId: assignment.title_id, assigneeUserId: assignment.assignee_user_id, reason: "already_revoked" },
        }, tx);
        throw new Error("Assignment is already revoked");
      }

      await tx`
        update bridge_title_operational_assignments
        set status = 'REVOKED',
            revoked_at = now(),
            revoked_by = ${actor.userId},
            revoke_reason = ${data.reason},
            updated_at = now()
        where id = ${assignment.id}
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.operational_assignment.revoked",
        entityType: "bridge_title_operational_assignment",
        entityId: assignment.id,
        metadata: {
          titleId: assignment.title_id,
          assigneeUserId: assignment.assignee_user_id,
          assignmentRole: assignment.assignment_role,
          reason: data.reason,
        },
      }, tx);
      return { assignmentId: assignment.id, status: "REVOKED" as const };
    });
  });

export const listTitleOperationalAssignments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(128) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    await requireSuperAdmin(actor, "list", data.titleId);
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      assignee_user_id: string;
      email: string;
      account_type: string;
      assignment_role: OperationalAssignmentRole;
      status: "ACTIVE" | "REVOKED";
      reason: string;
      assigned_by: string;
      created_at: string | Date;
      revoked_at: string | Date | null;
      revoked_by: string | null;
      revoke_reason: string | null;
    }>`
      select a.id, a.assignee_user_id, p.email, p.account_type,
        a.assignment_role, a.status, a.reason, a.assigned_by, a.created_at,
        a.revoked_at, a.revoked_by, a.revoke_reason
      from bridge_title_operational_assignments a
      join bridge_profiles p on p.user_id = a.assignee_user_id
      where a.title_id = ${data.titleId}
      order by a.created_at desc
    `;
    const iso = (value: string | Date | null) =>
      value == null ? null : value instanceof Date ? value.toISOString() : String(value);
    return {
      assignments: rows.map((row) => ({
        id: row.id,
        assigneeUserId: row.assignee_user_id,
        assigneeEmail: row.email,
        accountType: row.account_type,
        assignmentRole: row.assignment_role,
        status: row.status,
        reason: row.reason,
        assignedBy: row.assigned_by,
        createdAt: iso(row.created_at),
        revokedAt: iso(row.revoked_at),
        revokedBy: row.revoked_by,
        revokeReason: row.revoke_reason,
      })),
    };
  });

export const listMyOperationalAssignments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      return { assignments: [] };
    }
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      title_name: string;
      assignment_role: OperationalAssignmentRole;
      created_at: string | Date;
    }>`
      select a.id, a.title_id, t.name as title_name, a.assignment_role, a.created_at
      from bridge_title_operational_assignments a
      join bridge_titles t on t.id = a.title_id
      where a.assignee_user_id = ${actor.userId}
        and a.status = 'ACTIVE'
      order by a.created_at desc
    `;
    return {
      assignments: rows.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        assignmentRole: row.assignment_role,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
    };
  });

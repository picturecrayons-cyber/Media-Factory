import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

const createTaskInput = z.object({
  titleId: z.string().min(8).max(160),
  assignedUserId: z.string().min(1).max(160),
  taskTitle: z.string().trim().min(3).max(180),
  description: z.string().trim().min(10).max(3000),
  dueAt: z.string().datetime().nullable().optional(),
});
const updateTaskInput = z.object({
  taskId: z.string().uuid(),
  status: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]),
});

async function requireStudioMember(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.accountType !== "studio" || actor.internalRole || !actor.organizationId) {
    throw new Error("Verified Studio organization access required");
  }
  const sql = await getSql();
  const rows = await sql<{ membership_role: string }>`select membership_role
    from bridge_organization_memberships
    where organization_id = ${actor.organizationId} and user_id = ${actor.userId}
      and status = 'active' limit 1`;
  if (!rows[0] || !["owner", "admin", "producer"].includes(rows[0].membership_role)) {
    throw new Error("Active Studio Owner, Admin or Producer membership required");
  }
  if (rows[0].membership_role === "admin") {
    const grants = await sql<{ permission_key: string }>`select permission_key from bridge_studio_admin_permissions
      where organization_id = ${actor.organizationId}::uuid and user_id = ${actor.userId}
        and permission_key = ${"studio.production.assign"} and revoked_at is null limit 1`;
    if (!grants[0]) throw new Error("Studio Admin has not been granted production-task management permission by the Owner");
  }
  return { ...actor, studioMembershipRole: rows[0].membership_role };
}

export const listProductionTasks = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireStudioMember(context.userId);
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; title_name: string; assigned_user_id: string;
      task_title: string; description: string; status: string; due_at: string | Date | null;
      created_at: string | Date; updated_at: string | Date;
    }>`select t.id, t.title_id, b.name as title_name, t.assigned_user_id,
        t.task_title, t.description, t.status, t.due_at, t.created_at, t.updated_at
      from bridge_production_tasks t
      join bridge_titles b on b.id = t.title_id
      where t.organization_id = ${actor.organizationId}
        and (${actor.studioMembershipRole === "owner" || actor.studioMembershipRole === "admin"}
          or t.assigned_user_id = ${actor.userId})
      order by t.created_at desc limit 200`;
    const assignmentOptions = actor.studioMembershipRole === "owner" || actor.studioMembershipRole === "admin"
      ? {
          titles: await sql<{ id: string; name: string }>`select id, name from bridge_titles
            where owner_account_type = ${"studio"} and owner_organization_id = ${actor.organizationId}
              and submission_type = ${"finished_film"} and merged_into_title_id is null
            order by updated_at desc limit 200`,
          producers: await sql<{ user_id: string; display_name: string }>`select m.user_id, p.display_name
            from bridge_organization_memberships m join bridge_profiles p on p.user_id = m.user_id
            where m.organization_id = ${actor.organizationId} and m.membership_role = ${"producer"}
              and m.status = ${"active"} and p.account_type = ${"studio"}
            order by p.display_name`,
        }
      : { titles: [], producers: [] };
    return { ...assignmentOptions, tasks: rows.map((row) => ({
      id: row.id, titleId: row.title_id, titleName: row.title_name,
      assignedUserId: row.assigned_user_id, taskTitle: row.task_title,
      description: row.description, status: row.status,
      dueAt: row.due_at ? String(row.due_at) : null,
      createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    })) };
  });

export const createProductionTask = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createTaskInput)
  .handler(async ({ context, data }) => {
    const actor = await requireStudioMember(context.userId);
    if (actor.studioMembershipRole !== "owner" && actor.studioMembershipRole !== "admin") {
      throw new Error("Only Studio Owner or Admin can assign production tasks");
    }
    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const assignee = await tx<{ user_id: string }>`select m.user_id
        from bridge_organization_memberships m join bridge_profiles p on p.user_id = m.user_id
        where m.organization_id = ${actor.organizationId} and m.user_id = ${data.assignedUserId}
          and m.membership_role = 'producer' and m.status = 'active'
          and p.account_type = 'studio' limit 1`;
      if (!assignee[0]) throw new Error("Assignee must be an active Producer in this Studio");
      const title = await tx<{ id: string }>`select id from bridge_titles
        where id = ${data.titleId} and owner_account_type = 'studio'
          and owner_organization_id = ${actor.organizationId}
          and submission_type = 'finished_film' and merged_into_title_id is null limit 1`;
      if (!title[0]) throw new Error("Finished film is not owned by this Studio");
      const rows = await tx<{ id: string }>`insert into bridge_production_tasks
        (organization_id, title_id, assigned_user_id, task_title, description, due_at, created_by)
        values (${actor.organizationId}::uuid, ${data.titleId}, ${data.assignedUserId},
          ${data.taskTitle}, ${data.description}, ${data.dueAt ?? null}, ${actor.userId})
        returning id`;
      await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'production.task_assigned', 'bridge_production_task',
          ${rows[0].id}, ${JSON.stringify({ titleId: data.titleId, assignedUserId: data.assignedUserId })})`;
      return { taskId: rows[0].id };
    });
  });

export const updateProductionTaskStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateTaskInput)
  .handler(async ({ context, data }) => {
    const actor = await requireStudioMember(context.userId);
    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; status: string }>`select id, status
        from bridge_production_tasks
        where id = ${data.taskId}::uuid and organization_id = ${actor.organizationId}
          and (${actor.studioMembershipRole === "owner" || actor.studioMembershipRole === "admin"}
            or assigned_user_id = ${actor.userId})
        for update`;
      if (!rows[0]) throw new Error("Production task not found or not assigned to this identity");
      await tx`update bridge_production_tasks set status = ${data.status}, updated_at = now()
        where id = ${data.taskId}::uuid and organization_id = ${actor.organizationId}`;
      await tx`insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (${actor.userId}, 'production.task_status_updated', 'bridge_production_task',
          ${data.taskId}, ${JSON.stringify({ previousStatus: rows[0].status, status: data.status })})`;
      return { taskId: data.taskId, status: data.status };
    });
  });

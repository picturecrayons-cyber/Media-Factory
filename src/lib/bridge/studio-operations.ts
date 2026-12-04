import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";

const productionType = z.enum(["FEATURE", "SHORT", "SERIES", "DOCUMENTARY", "OTHER"]);
const productionStatus = z.enum(["PRE_PRODUCTION", "IN_PRODUCTION", "WRAP", "POST_PRODUCTION", "COMPLETED", "ON_HOLD"]);
const scheduleType = z.enum(["PRE_PRODUCTION", "SHOOT_DAY", "WRAP", "DIT_HANDOFF", "POST_PRODUCTION", "DELIVERY", "OTHER"]);
const scheduleStatus = z.enum(["SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);

const dateOnly = z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/);
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)), "Valid date and time required");

const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(180),
  projectCode: z.string().trim().max(60).nullable().optional(),
  productionType: productionType.default("FEATURE"),
  plannedStartDate: dateOnly.nullable().optional(),
  plannedEndDate: dateOnly.nullable().optional(),
  primaryLocation: z.string().trim().max(240).nullable().optional(),
}).refine(
  (value) => !value.plannedStartDate || !value.plannedEndDate || value.plannedEndDate >= value.plannedStartDate,
  "Planned end date must be on or after the start date",
);

const projectStatusSchema = z.object({
  projectId: z.string().uuid(),
  status: productionStatus,
});

const createScheduleSchema = z.object({
  titleId: z.string().min(8).max(160),
  eventType: scheduleType,
  eventName: z.string().trim().min(1).max(180),
  startsAt: timestamp,
  endsAt: timestamp,
  location: z.string().trim().max(240).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
}).refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), "Event end must be after event start");

const scheduleStatusSchema = z.object({
  eventId: z.string().uuid(),
  status: scheduleStatus,
});

type StudioAccess = {
  userId: string;
  organizationId: string;
  membershipRole: string;
  sql: Awaited<ReturnType<typeof getSql>>;
};

async function requireStudioAccess(userId: string, write = false): Promise<StudioAccess> {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole || actor.accountType !== "studio" || !actor.organizationId) {
    throw new Error("Verified Studio organization access is required");
  }
  const sql = await getSql();
  const memberships = await sql<{ membership_role: string }>`
    select m.membership_role
    from bridge_organization_memberships m
    join bridge_organizations o on o.id = m.organization_id
    where m.organization_id = ${actor.organizationId}::uuid
      and m.user_id = ${actor.userId}
      and m.status = 'active'
      and o.status = 'active'
    limit 1
  `;
  const role = memberships[0]?.membership_role;
  if (!role) throw new Error("Active Studio organization membership is required");
  if (write && !["owner", "admin", "producer"].includes(role)) {
    throw new Error("Studio owner, admin or producer membership is required for changes");
  }
  return { userId: actor.userId, organizationId: actor.organizationId, membershipRole: role, sql };
}

async function requireStudioFinishedTitle(
  sql: Awaited<ReturnType<typeof getSql>>,
  titleId: string,
  organizationId: string,
) {
  const rows = await sql<{ id: string; name: string }>`
    select id, name
    from bridge_titles
    where id = ${titleId}
      and owner_account_type = 'studio'
      and (
        owner_organization_id = ${organizationId}
        or (
          owner_organization_id is null
          and exists (
            select 1 from bridge_profiles owner_profile
            where owner_profile.user_id = bridge_titles.owner_user_id
              and owner_profile.account_type = 'studio'
              and owner_profile.organization_id = ${organizationId}
          )
        )
      )
      and submission_type = 'finished_film'
      and merged_into_title_id is null
    limit 1
  `;
  if (!rows[0]) throw new Error("Finished film was not found in the active Studio organization");
  return rows[0];
}

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export const listStudioProductionTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const access = await requireStudioAccess(context.userId);
    const classificationColumn = await access.sql<{ exists: boolean }>`
      select exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'bridge_titles'
          and column_name = 'record_classification'
      ) as exists
    `;
    const rows = classificationColumn[0]?.exists
      ? await access.sql<{ id: string; name: string }>`
          select id, name from bridge_titles
          where owner_account_type = 'studio'
            and (
              owner_organization_id = ${access.organizationId}
              or (owner_organization_id is null and exists (
                select 1 from bridge_profiles owner_profile
                where owner_profile.user_id = bridge_titles.owner_user_id
                  and owner_profile.account_type = 'studio'
                  and owner_profile.organization_id = ${access.organizationId}
              ))
            )
            and submission_type = 'finished_film'
            and merged_into_title_id is null
            and record_classification is distinct from 'TEST'
          order by name
        `
      : await access.sql<{ id: string; name: string }>`
          select id, name from bridge_titles
          where owner_account_type = 'studio'
            and (
              owner_organization_id = ${access.organizationId}
              or (owner_organization_id is null and exists (
                select 1 from bridge_profiles owner_profile
                where owner_profile.user_id = bridge_titles.owner_user_id
                  and owner_profile.account_type = 'studio'
                  and owner_profile.organization_id = ${access.organizationId}
              ))
            )
            and submission_type = 'finished_film'
            and merged_into_title_id is null
          order by name
        `;
    return { titles: rows };
  });

export const listStudioProductionWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const access = await requireStudioAccess(context.userId);
    const [projects, events] = await Promise.all([
      access.sql<{
        id: string; name: string; project_code: string | null; production_type: string; status: string;
        planned_start_date: string | null; planned_end_date: string | null; primary_location: string | null;
        created_at: string | Date; updated_at: string | Date;
      }>`
        select id, name, project_code, production_type, status,
          planned_start_date::text, planned_end_date::text, primary_location, created_at, updated_at
        from bridge_production_projects
        where organization_id = ${access.organizationId}::uuid
        order by updated_at desc
        limit 100
      `,
      access.sql<{
        id: string; title_id: string; title_name: string; event_type: string; event_name: string;
        starts_at: string | Date; ends_at: string | Date; location: string | null; notes: string | null;
        status: string; created_at: string | Date; updated_at: string | Date;
      }>`
        select e.id, e.title_id, t.name as title_name, e.event_type, e.event_name,
          e.starts_at, e.ends_at, e.location, e.notes, e.status, e.created_at, e.updated_at
        from bridge_production_schedule_events e
        join bridge_titles t on t.id = e.title_id
        where e.organization_id = ${access.organizationId}::uuid
        order by e.starts_at asc
        limit 200
      `,
    ]);
    return {
      canManage: ["owner", "admin", "producer"].includes(access.membershipRole),
      projects: projects.map((row) => ({
        id: row.id, name: row.name, projectCode: row.project_code,
        productionType: row.production_type, status: row.status,
        plannedStartDate: row.planned_start_date, plannedEndDate: row.planned_end_date,
        primaryLocation: row.primary_location, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
      })),
      events: events.map((row) => ({
        id: row.id, titleId: row.title_id, titleName: row.title_name,
        eventType: row.event_type, eventName: row.event_name,
        startsAt: iso(row.starts_at), endsAt: iso(row.ends_at),
        location: row.location, notes: row.notes, status: row.status,
        createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
      })),
    };
  });

export const createStudioProductionProject = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createProjectSchema)
  .handler(async ({ context, data }) => {
    const access = await requireStudioAccess(context.userId, true);
    return access.sql.transaction(async (tx) => {
      const [project] = await tx<{
        id: string; name: string; project_code: string | null; production_type: string; status: string;
        planned_start_date: string | null; planned_end_date: string | null; primary_location: string | null;
        created_at: string | Date; updated_at: string | Date;
      }>`
        insert into bridge_production_projects (
          organization_id, name, project_code, production_type, status,
          planned_start_date, planned_end_date, primary_location, created_by, updated_by
        ) values (
          ${access.organizationId}::uuid, ${data.name}, ${data.projectCode?.trim() || null},
          ${data.productionType}, 'PRE_PRODUCTION', ${data.plannedStartDate ?? null},
          ${data.plannedEndDate ?? null}, ${data.primaryLocation?.trim() || null},
          ${access.userId}, ${access.userId}
        )
        returning id, name, project_code, production_type, status,
          planned_start_date::text, planned_end_date::text, primary_location, created_at, updated_at
      `;
      if (!project) throw new Error("Production project could not be created");
      await writeAudit({
        actorUserId: access.userId,
        action: "studio.production_project.created",
        entityType: "bridge_production_project",
        entityId: project.id,
        metadata: { organizationId: access.organizationId, productionType: project.production_type },
      }, tx);
      return {
        id: project.id, name: project.name, projectCode: project.project_code,
        productionType: project.production_type, status: project.status,
        plannedStartDate: project.planned_start_date, plannedEndDate: project.planned_end_date,
        primaryLocation: project.primary_location, createdAt: iso(project.created_at), updatedAt: iso(project.updated_at),
      };
    });
  });

export const updateStudioProductionProjectStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(projectStatusSchema)
  .handler(async ({ context, data }) => {
    const access = await requireStudioAccess(context.userId, true);
    return access.sql.transaction(async (tx) => {
      const [project] = await tx<{ id: string; status: string }>`
        update bridge_production_projects
        set status = ${data.status}, updated_by = ${access.userId}, updated_at = now()
        where id = ${data.projectId}::uuid
          and organization_id = ${access.organizationId}::uuid
        returning id, status
      `;
      if (!project) throw new Error("Production project was not found in this Studio organization");
      await writeAudit({
        actorUserId: access.userId,
        action: "studio.production_project.status_changed",
        entityType: "bridge_production_project",
        entityId: project.id,
        metadata: { status: project.status },
      }, tx);
      return project;
    });
  });

export const createStudioScheduleEvent = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createScheduleSchema)
  .handler(async ({ context, data }) => {
    const access = await requireStudioAccess(context.userId, true);
    const title = await requireStudioFinishedTitle(access.sql, data.titleId, access.organizationId);
    return access.sql.transaction(async (tx) => {
      const [event] = await tx<{ id: string; status: string; title_id: string; event_name: string }>`
        insert into bridge_production_schedule_events (
          organization_id, title_id, event_type, event_name, starts_at, ends_at,
          location, notes, created_by, updated_by
        ) values (
          ${access.organizationId}::uuid, ${title.id}, ${data.eventType}, ${data.eventName},
          ${data.startsAt}::timestamptz, ${data.endsAt}::timestamptz,
          ${data.location?.trim() || null}, ${data.notes?.trim() || null},
          ${access.userId}, ${access.userId}
        )
        returning id, status, title_id, event_name
      `;
      if (!event) throw new Error("Schedule event could not be created");
      await writeAudit({
        actorUserId: access.userId,
        action: "studio.schedule_event.created",
        entityType: "bridge_production_schedule_event",
        entityId: event.id,
        metadata: { organizationId: access.organizationId, titleId: event.title_id, eventName: event.event_name },
      }, tx);
      return event;
    });
  });

export const updateStudioScheduleEventStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(scheduleStatusSchema)
  .handler(async ({ context, data }) => {
    const access = await requireStudioAccess(context.userId, true);
    return access.sql.transaction(async (tx) => {
      const [event] = await tx<{ id: string; status: string }>`
        update bridge_production_schedule_events
        set status = ${data.status}, updated_by = ${access.userId}, updated_at = now()
        where id = ${data.eventId}::uuid
          and organization_id = ${access.organizationId}::uuid
        returning id, status
      `;
      if (!event) throw new Error("Schedule event was not found in this Studio organization");
      await writeAudit({
        actorUserId: access.userId,
        action: "studio.schedule_event.status_changed",
        entityType: "bridge_production_schedule_event",
        entityId: event.id,
        metadata: { status: event.status },
      }, tx);
      return event;
    });
  });

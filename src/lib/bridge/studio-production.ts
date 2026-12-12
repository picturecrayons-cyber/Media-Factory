import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

async function requireStudioScope(userId: string, permission: "title.read_own" | "title.create") {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.accountType !== "studio" || !actor.organizationId) {
    throw new Error("Active Studio organisation membership required");
  }
  assertPermission(actor, permission);
  return actor;
}

async function assertOwnedTitle(titleId: string, organizationId: string) {
  const sql = await getSql();
  const rows = await sql.query<{ id: string }>(
    "select id from public.bridge_titles where id=$1 and owner_account_type='studio' and owner_organization_id=$2 limit 1",
    [titleId, organizationId],
  );
  if (!rows[0]) throw new Error("Studio title not found");
}

export const listStudioProductionWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const actor = await requireStudioScope(context.userId, "title.read_own");
    const sql = await getSql();
    const orgId = actor.organizationId!;
    const [projects, milestones, events, callSheets, crew, quotes, orders] = await Promise.all([
      sql.query("select id,name,project_code,production_type,status,planned_start_date,planned_end_date,primary_location,created_at from public.bridge_production_projects where organization_id=$1 order by created_at desc limit 100", [orgId]),
      sql.query("select id,title_id,milestone_key,label,status,due_at,completed_at,notes from public.bridge_studio_production_milestones where organization_id=$1 order by due_at nulls last,created_at desc limit 200", [orgId]),
      sql.query("select id,title_id,event_type,label,starts_at,ends_at,location,status,notes from public.bridge_studio_schedule_events where organization_id=$1 order by starts_at asc limit 200", [orgId]),
      sql.query("select id,event_id,title_id,call_time,location,instructions,status from public.bridge_studio_call_sheets where organization_id=$1 order by call_time desc limit 100", [orgId]),
      sql.query("select id,event_id,title_id,crew_name,crew_role,contact_email,status,notes from public.bridge_studio_crew_assignments where organization_id=$1 order by created_at desc limit 200", [orgId]),
      sql.query("select id,quote_number,title_id,status,total_paise,currency,expires_at,created_at from public.bridge_service_quotes where user_id=$1 order by created_at desc limit 100", [actor.userId]),
      sql.query("select id,quote_id,title_id,status,amount_paise,currency,payment_id,refunded_amount_paise,created_at from public.bridge_service_orders where user_id=$1 order by created_at desc limit 100", [actor.userId]),
    ]);
    return { projects, milestones, events, callSheets, crew, quotes, orders };
  });

export const createStudioProductionProject = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    name: z.string().trim().min(2).max(160),
    projectCode: z.string().trim().max(40).optional(),
    productionType: z.enum(["FEATURE", "SHORT", "SERIES", "DOCUMENTARY", "OTHER"]).default("FEATURE"),
    plannedStartDate: z.string().date().optional(),
    plannedEndDate: z.string().date().optional(),
    primaryLocation: z.string().trim().max(200).optional(),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioScope(context.userId, "title.create");
    if (data.plannedStartDate && data.plannedEndDate && data.plannedEndDate < data.plannedStartDate) {
      throw new Error("Planned end date must not be before start date");
    }
    const sql = await getSql();
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_production_projects(organization_id,name,project_code,production_type,status,planned_start_date,planned_end_date,primary_location,created_by,updated_by) values($1,$2,$3,$4,'PRE_PRODUCTION',$5,$6,$7,$8,$8) returning id",
      [actor.organizationId, data.name, data.projectCode || null, data.productionType, data.plannedStartDate || null, data.plannedEndDate || null, data.primaryLocation || null, actor.userId],
    );
    if (!rows[0]) throw new Error("Production project could not be created");
    await writeAudit({ actorUserId: actor.userId, action: "studio.production_project.created", entityType: "bridge_production_project", entityId: rows[0].id, metadata: { organizationId: actor.organizationId, productionType: data.productionType } });
    return { projectId: rows[0].id };
  });

export const createStudioProductionMilestone = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    milestoneKey: z.string().trim().min(2).max(80),
    label: z.string().trim().min(2).max(160),
    dueAt: z.string().datetime().optional(),
    notes: z.string().trim().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioScope(context.userId, "title.create");
    await assertOwnedTitle(data.titleId, actor.organizationId!);
    const sql = await getSql();
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_studio_production_milestones(organization_id,title_id,milestone_key,label,status,due_at,notes,created_by,updated_by) values($1,$2,$3,$4,'NOT_STARTED',$5,$6,$7,$7) returning id",
      [actor.organizationId, data.titleId, data.milestoneKey, data.label, data.dueAt || null, data.notes || null, actor.userId],
    );
    if (!rows[0]) throw new Error("Milestone could not be created");
    await writeAudit({ actorUserId: actor.userId, action: "studio.production_milestone.created", entityType: "bridge_studio_production_milestone", entityId: rows[0].id, metadata: { titleId: data.titleId } });
    return { milestoneId: rows[0].id };
  });

export const createStudioScheduleEvent = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    eventType: z.enum(["PRE_PRODUCTION", "SHOOT", "POST_PRODUCTION", "DELIVERY", "OTHER"]),
    label: z.string().trim().min(2).max(160),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    location: z.string().trim().max(240).optional(),
    notes: z.string().trim().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioScope(context.userId, "title.create");
    await assertOwnedTitle(data.titleId, actor.organizationId!);
    if (new Date(data.endsAt) <= new Date(data.startsAt)) throw new Error("Event end must be after event start");
    const sql = await getSql();
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_studio_schedule_events(organization_id,title_id,event_type,label,starts_at,ends_at,location,status,notes,created_by,updated_by) values($1,$2,$3,$4,$5,$6,$7,'PLANNED',$8,$9,$9) returning id",
      [actor.organizationId, data.titleId, data.eventType, data.label, data.startsAt, data.endsAt, data.location || null, data.notes || null, actor.userId],
    );
    if (!rows[0]) throw new Error("Schedule event could not be created");
    await writeAudit({ actorUserId: actor.userId, action: "studio.schedule_event.created", entityType: "bridge_studio_schedule_event", entityId: rows[0].id, metadata: { titleId: data.titleId, eventType: data.eventType } });
    return { eventId: rows[0].id };
  });

export const createStudioCallSheet = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    eventId: z.string().uuid(),
    titleId: z.string().min(8),
    callTime: z.string().datetime(),
    location: z.string().trim().min(1).max(240),
    instructions: z.string().trim().max(4000).optional(),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioScope(context.userId, "title.create");
    await assertOwnedTitle(data.titleId, actor.organizationId!);
    const sql = await getSql();
    const event = await sql.query<{ id: string }>(
      "select id from public.bridge_studio_schedule_events where id=$1 and organization_id=$2 and title_id=$3 limit 1",
      [data.eventId, actor.organizationId, data.titleId],
    );
    if (!event[0]) throw new Error("Schedule event not found for this Studio title");
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_studio_call_sheets(event_id,organization_id,title_id,call_time,location,instructions,status,created_by,updated_by) values($1,$2,$3,$4,$5,$6,'DRAFT',$7,$7) returning id",
      [data.eventId, actor.organizationId, data.titleId, data.callTime, data.location, data.instructions || null, actor.userId],
    );
    if (!rows[0]) throw new Error("Call sheet could not be created");
    await writeAudit({ actorUserId: actor.userId, action: "studio.call_sheet.created", entityType: "bridge_studio_call_sheet", entityId: rows[0].id, metadata: { eventId: data.eventId, titleId: data.titleId } });
    return { callSheetId: rows[0].id };
  });

export const createStudioCrewAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    eventId: z.string().uuid(),
    titleId: z.string().min(8),
    crewName: z.string().trim().min(1).max(160),
    crewRole: z.string().trim().min(1).max(120),
    contactEmail: z.string().email().max(320).optional(),
    notes: z.string().trim().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireStudioScope(context.userId, "title.create");
    await assertOwnedTitle(data.titleId, actor.organizationId!);
    const sql = await getSql();
    const event = await sql.query<{ id: string }>(
      "select id from public.bridge_studio_schedule_events where id=$1 and organization_id=$2 and title_id=$3 limit 1",
      [data.eventId, actor.organizationId, data.titleId],
    );
    if (!event[0]) throw new Error("Schedule event not found for this Studio title");
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_studio_crew_assignments(event_id,organization_id,title_id,crew_name,crew_role,contact_email,status,notes,created_by,updated_by) values($1,$2,$3,$4,$5,$6,'INVITED',$7,$8,$8) returning id",
      [data.eventId, actor.organizationId, data.titleId, data.crewName, data.crewRole, data.contactEmail || null, data.notes || null, actor.userId],
    );
    if (!rows[0]) throw new Error("Crew assignment could not be created");
    await writeAudit({ actorUserId: actor.userId, action: "studio.crew_assignment.created", entityType: "bridge_studio_crew_assignment", entityId: rows[0].id, metadata: { eventId: data.eventId, titleId: data.titleId, crewRole: data.crewRole } });
    return { crewAssignmentId: rows[0].id };
  });

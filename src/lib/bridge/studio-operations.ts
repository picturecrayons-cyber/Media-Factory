import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { writeAudit } from "./audit";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import {
  canManageStudioOperations,
  canViewStudioFinance,
  isValidScheduleWindow,
  type StudioMembershipRole,
} from "./studio-operations-policy";

const studioRoles = ["owner", "admin", "producer", "dit"] as const;

async function requireStudioActor(userId: string) {
  const actor = await requireVerifiedActor(userId);
  if (actor.accountType !== "studio" || actor.internalRole || !actor.organizationId) {
    throw new Error("Verified Studio organization access is required");
  }
  const sql = await getSql();
  const rows = await sql<{ membership_role: string }>`
    select membership_role
    from bridge_organization_memberships
    where organization_id = ${actor.organizationId}
      and user_id = ${actor.userId}
      and status = 'active'
    limit 1
  `;
  const role = rows[0]?.membership_role;
  if (!role || !studioRoles.includes(role as (typeof studioRoles)[number])) {
    throw new Error("An active Studio owner, admin, producer or DIT membership is required");
  }
  return { actor, organizationId: actor.organizationId, role: role as StudioMembershipRole };
}

async function requireManageStudio(userId: string) {
  const studio = await requireStudioActor(userId);
  if (!canManageStudioOperations(studio.role)) {
    throw new Error("Only the active Studio owner, admin or producer can manage production operations");
  }
  return studio;
}

async function requireStudioTitle(sql: Awaited<ReturnType<typeof getSql>>, titleId: string, organizationId: string) {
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

async function requireStudioEvent(sql: Awaited<ReturnType<typeof getSql>>, eventId: string, organizationId: string) {
  const rows = await sql<{ id: string; title_id: string }>`
    select id, title_id from bridge_studio_schedule_events
    where id = ${eventId}::uuid and organization_id = ${organizationId}
    limit 1
  `;
  if (!rows[0]) throw new Error("Production schedule event was not found in the active Studio organization");
  return rows[0];
}

const eventInput = z.object({
  eventId: z.string().uuid().optional(),
  titleId: z.string().min(1),
  eventType: z.enum(["PRE_PRODUCTION", "SHOOT", "POST_PRODUCTION", "DELIVERY", "OTHER"]),
  label: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  location: z.string().trim().max(300).nullable().optional(),
  status: z.enum(["PLANNED", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]).default("PLANNED"),
  notes: z.string().max(3000).nullable().optional(),
});

const milestoneInput = z.object({
  milestoneId: z.string().uuid().optional(),
  titleId: z.string().min(1),
  milestoneKey: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  status: z.enum(["NOT_STARTED", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"]).default("NOT_STARTED"),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  notes: z.string().max(3000).nullable().optional(),
});

const callSheetInput = z.object({
  callSheetId: z.string().uuid().optional(),
  eventId: z.string().uuid(),
  callTime: z.string().datetime({ offset: true }),
  location: z.string().trim().min(1).max(300),
  instructions: z.string().max(5000).nullable().optional(),
  status: z.enum(["DRAFT", "ISSUED", "CANCELLED"]).default("DRAFT"),
});

const crewInput = z.object({
  assignmentId: z.string().uuid().optional(),
  eventId: z.string().uuid(),
  memberUserId: z.string().min(1).nullable().optional(),
  crewName: z.string().trim().max(160).optional().default(""),
  crewRole: z.string().trim().min(1).max(120),
  contactEmail: z.string().trim().email().max(320).nullable().optional(),
  status: z.enum(["INVITED", "CONFIRMED", "DECLINED", "REMOVED"]).default("INVITED"),
  notes: z.string().max(2000).nullable().optional(),
});

export const getStudioOperationsWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const studio = await requireStudioActor(context.userId);
    const sql = await getSql();
    const organizationId = studio.organizationId;
    const canManage = canManageStudioOperations(studio.role);
    const canViewFinance = canViewStudioFinance(studio.role);

    const titles = await sql<any>`
      select id,name,status,year,runtime_minutes
      from bridge_titles
      where owner_account_type='studio'
        and (
          owner_organization_id=${organizationId}
          or (owner_organization_id is null and exists (
            select 1 from bridge_profiles p
            where p.user_id=bridge_titles.owner_user_id
              and p.account_type='studio' and p.organization_id=${organizationId}
          ))
        )
        and submission_type='finished_film' and merged_into_title_id is null
      order by updated_at desc limit 100
    `;

    const events = await sql<any>`
      select e.id,e.title_id,t.name as title_name,e.event_type,e.label,e.starts_at,e.ends_at,
        e.location,e.status,e.notes,e.created_at,e.updated_at,
        (select count(*)::int from bridge_studio_crew_assignments c
          where c.event_id=e.id and c.status not in ('DECLINED','REMOVED')) as crew_count,
        exists(select 1 from bridge_studio_call_sheets cs where cs.event_id=e.id) as has_call_sheet
      from bridge_studio_schedule_events e join bridge_titles t on t.id=e.title_id
      where e.organization_id=${organizationId}
        and (
          ${canManage}
          or exists (
            select 1 from bridge_studio_crew_assignments c
            where c.event_id=e.id and c.member_user_id=${studio.actor.userId}
              and c.status in ('INVITED','CONFIRMED')
          )
        )
      order by e.starts_at asc limit 150
    `;

    const milestones = canManage ? await sql<any>`
      select m.id,m.title_id,t.name as title_name,m.milestone_key,m.label,m.status,m.due_at,
        m.completed_at,m.notes,m.updated_at
      from bridge_studio_production_milestones m join bridge_titles t on t.id=m.title_id
      where m.organization_id=${organizationId}
      order by m.due_at asc nulls last,m.updated_at desc limit 200
    ` : [];

    const callSheets = await sql<any>`
      select cs.id,cs.event_id,cs.title_id,cs.call_time,cs.location,cs.instructions,cs.status,
        e.label as event_label,e.starts_at
      from bridge_studio_call_sheets cs join bridge_studio_schedule_events e on e.id=cs.event_id
      where cs.organization_id=${organizationId}
        and (
          ${canManage}
          or exists (
            select 1 from bridge_studio_crew_assignments c
            where c.event_id=e.id and c.member_user_id=${studio.actor.userId}
              and c.status in ('INVITED','CONFIRMED')
          )
        )
      order by cs.call_time asc limit 150
    `;

    const crew = await sql<any>`
      select c.id,c.event_id,c.title_id,c.crew_name,c.crew_role,c.member_user_id,
        case when ${canManage} then c.contact_email else null end as contact_email,
        c.status,c.notes,e.label as event_label,e.starts_at
      from bridge_studio_crew_assignments c join bridge_studio_schedule_events e on e.id=c.event_id
      where c.organization_id=${organizationId}
        and (${canManage} or (c.member_user_id=${studio.actor.userId} and c.status in ('INVITED','CONFIRMED')))
      order by e.starts_at asc,c.crew_role asc limit 250
    `;

    const ditSessions = await sql<any>`
      select s.id,s.title_id,t.name as title_name,s.camera_unit,s.camera_label,s.card_label,
        s.shoot_date,s.status,s.source_file_count,s.source_total_bytes,s.signed_off_at,s.created_at
      from bridge_dit_ingest_sessions s join bridge_titles t on t.id=s.title_id
      where s.organization_id=${organizationId}
      order by s.shoot_date desc,s.created_at desc limit 150
    `;

    const storage = await sql<any>`
      select o.copy_type,count(*) filter (where o.status='VERIFIED')::int as verified_files,
        coalesce(sum(o.byte_size) filter (where o.status='VERIFIED'),0)::bigint as verified_bytes
      from bridge_dit_storage_objects o
      join bridge_dit_ingest_sessions s on s.id=o.session_id
      where s.organization_id=${organizationId}
      group by o.copy_type
    `;

    const statements = canViewFinance ? await sql<any>`
      select s.id,s.title_id,t.name as title_name,s.revenue_received_paise,
        s.creator_payable_paise,s.investor_payable_paise,s.bridge_share_paise,
        s.currency,s.status,s.settled_at,s.created_at,
        jsonb_array_length(coalesce(s.evidence,'[]'::jsonb))::int as evidence_count
      from bridge_title_settlements s join bridge_titles t on t.id=s.title_id
      where t.owner_account_type='studio'
        and (
          t.owner_organization_id=${organizationId}
          or (t.owner_organization_id is null and exists (
            select 1 from bridge_profiles p
            where p.user_id=t.owner_user_id and p.account_type='studio'
              and p.organization_id=${organizationId}
          ))
        )
      order by s.created_at desc limit 150
    ` : [];

    const reconciledSnapshots = canViewFinance ? await sql<any>`
      select r.id,r.title_id,t.name as title_name,r.period_start,r.period_end,
        r.status,r.source_hash,r.created_at
      from bridge_tvod_reconciliation_snapshots r join bridge_titles t on t.id=r.title_id
      where r.status='RECONCILED' and t.owner_account_type='studio'
        and (
          t.owner_organization_id=${organizationId}
          or (t.owner_organization_id is null and exists (
            select 1 from bridge_profiles p
            where p.user_id=t.owner_user_id and p.account_type='studio'
              and p.organization_id=${organizationId}
          ))
        )
      order by r.period_start desc limit 150
    ` : [];

    const members = canManage ? await sql<any>`
      select m.user_id,coalesce(nullif(p.display_name,''),p.email) as display_name,m.membership_role
      from bridge_organization_memberships m join bridge_profiles p on p.user_id=m.user_id
      where m.organization_id=${organizationId} and m.status='active' and p.account_type='studio'
      order by m.membership_role,p.display_name
    ` : [];

    return { membershipRole: studio.role, canManage, canViewFinance, titles, events, milestones, callSheets, crew, ditSessions, storage, statements, reconciledSnapshots, members };
  });

export const saveStudioScheduleEvent = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eventInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const studio = await requireManageStudio(context.userId);
    if (!isValidScheduleWindow(data.startsAt, data.endsAt)) throw new Error("Schedule end must be after its start");
    const sql = await getSql();
    await requireStudioTitle(sql, data.titleId, studio.organizationId);
    const id = await sql.transaction(async (tx) => {
      if (data.eventId) {
        const rows = await tx<{ id: string }>`
          update bridge_studio_schedule_events
          set event_type=${data.eventType},label=${data.label},starts_at=${data.startsAt},
            ends_at=${data.endsAt},location=${data.location ?? null},status=${data.status},
            notes=${data.notes ?? null},updated_by=${studio.actor.userId},updated_at=now()
          where id=${data.eventId}::uuid and organization_id=${studio.organizationId}
            and title_id=${data.titleId}
          returning id
        `;
        if (!rows[0]) throw new Error("Schedule event was not found in this Studio title");
        await writeAudit({ actorUserId: studio.actor.userId, action: "studio.schedule_event.updated", entityType: "bridge_studio_schedule_event", entityId: rows[0].id, metadata: { titleId: data.titleId, status: data.status } }, tx);
        return rows[0].id;
      }
      const rows = await tx<{ id: string }>`
        insert into bridge_studio_schedule_events
          (organization_id,title_id,event_type,label,starts_at,ends_at,location,status,notes,created_by,updated_by)
        values
          (${studio.organizationId},${data.titleId},${data.eventType},${data.label},${data.startsAt},${data.endsAt},
           ${data.location ?? null},${data.status},${data.notes ?? null},${studio.actor.userId},${studio.actor.userId})
        returning id
      `;
      await writeAudit({ actorUserId: studio.actor.userId, action: "studio.schedule_event.created", entityType: "bridge_studio_schedule_event", entityId: rows[0].id, metadata: { titleId: data.titleId, eventType: data.eventType, status: data.status } }, tx);
      return rows[0].id;
    });
    return { id };
  });

export const saveStudioMilestone = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(milestoneInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const studio = await requireManageStudio(context.userId);
    const sql = await getSql();
    await requireStudioTitle(sql, data.titleId, studio.organizationId);
    const completedAt = data.status === "COMPLETED" ? new Date().toISOString() : null;
    const rows = await sql.transaction(async (tx) => {
      const result = data.milestoneId
        ? await tx<{ id: string }>`
            update bridge_studio_production_milestones
            set milestone_key=${data.milestoneKey},label=${data.label},status=${data.status},
              due_at=${data.dueAt ?? null},completed_at=${completedAt},notes=${data.notes ?? null},
              updated_by=${studio.actor.userId},updated_at=now()
            where id=${data.milestoneId}::uuid and organization_id=${studio.organizationId}
              and title_id=${data.titleId}
            returning id
          `
        : await tx<{ id: string }>`
            insert into bridge_studio_production_milestones
              (organization_id,title_id,milestone_key,label,status,due_at,completed_at,notes,created_by,updated_by)
            values
              (${studio.organizationId},${data.titleId},${data.milestoneKey},${data.label},${data.status},
               ${data.dueAt ?? null},${completedAt},${data.notes ?? null},${studio.actor.userId},${studio.actor.userId})
            on conflict (title_id,milestone_key) do update
              set label=excluded.label,status=excluded.status,due_at=excluded.due_at,
                completed_at=excluded.completed_at,notes=excluded.notes,
                updated_by=excluded.updated_by,updated_at=now()
              where bridge_studio_production_milestones.organization_id=excluded.organization_id
            returning id
          `;
      if (!result[0]) throw new Error("Milestone could not be saved for this Studio title");
      await writeAudit({ actorUserId: studio.actor.userId, action: "studio.production_milestone.saved", entityType: "bridge_studio_production_milestone", entityId: result[0].id, metadata: { titleId: data.titleId, milestoneKey: data.milestoneKey, status: data.status } }, tx);
      return result;
    });
    return { id: rows[0].id };
  });

export const saveStudioCallSheet = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(callSheetInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const studio = await requireManageStudio(context.userId);
    const sql = await getSql();
    const event = await requireStudioEvent(sql, data.eventId, studio.organizationId);
    await requireStudioTitle(sql, event.title_id, studio.organizationId);
    const rows = await sql.transaction(async (tx) => {
      const result = data.callSheetId
        ? await tx<{ id: string }>`
            update bridge_studio_call_sheets
            set call_time=${data.callTime},location=${data.location},instructions=${data.instructions ?? null},
              status=${data.status},updated_by=${studio.actor.userId},updated_at=now()
            where id=${data.callSheetId}::uuid and event_id=${data.eventId}::uuid
              and organization_id=${studio.organizationId}
            returning id
          `
        : await tx<{ id: string }>`
            insert into bridge_studio_call_sheets
              (event_id,organization_id,title_id,call_time,location,instructions,status,created_by,updated_by)
            values
              (${data.eventId}::uuid,${studio.organizationId},${event.title_id},${data.callTime},${data.location},
               ${data.instructions ?? null},${data.status},${studio.actor.userId},${studio.actor.userId})
            on conflict (event_id) do update
              set call_time=excluded.call_time,location=excluded.location,instructions=excluded.instructions,
                status=excluded.status,updated_by=excluded.updated_by,updated_at=now()
            returning id
          `;
      if (!result[0]) throw new Error("Call sheet could not be saved");
      await writeAudit({ actorUserId: studio.actor.userId, action: "studio.call_sheet.saved", entityType: "bridge_studio_call_sheet", entityId: result[0].id, metadata: { eventId: data.eventId, titleId: event.title_id, status: data.status } }, tx);
      return result;
    });
    return { id: rows[0].id };
  });

export const saveStudioCrewAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(crewInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const studio = await requireManageStudio(context.userId);
    const sql = await getSql();
    const event = await requireStudioEvent(sql, data.eventId, studio.organizationId);
    await requireStudioTitle(sql, event.title_id, studio.organizationId);
    let crewName = data.crewName.trim();
    if (data.memberUserId) {
      const members = await sql<{ display_name: string | null; email: string | null }>`
        select display_name,email from bridge_profiles p
        join bridge_organization_memberships m on m.user_id=p.user_id
        where m.organization_id=${studio.organizationId} and m.user_id=${data.memberUserId}
          and m.status='active' and p.account_type='studio'
        limit 1
      `;
      if (!members[0]) throw new Error("Crew member must have an active membership in this Studio organization");
      crewName = crewName || members[0].display_name || members[0].email || "Studio member";
    }
    if (!crewName) throw new Error("Crew member name is required");
    const rows = await sql.transaction(async (tx) => {
      const result = data.assignmentId
        ? await tx<{ id: string }>`
            update bridge_studio_crew_assignments
            set member_user_id=${data.memberUserId ?? null},crew_name=${crewName},crew_role=${data.crewRole},
              contact_email=${data.contactEmail ?? null},status=${data.status},notes=${data.notes ?? null},
              updated_by=${studio.actor.userId},updated_at=now()
            where id=${data.assignmentId}::uuid and event_id=${data.eventId}::uuid
              and organization_id=${studio.organizationId}
            returning id
          `
        : await tx<{ id: string }>`
            insert into bridge_studio_crew_assignments
              (event_id,organization_id,title_id,member_user_id,crew_name,crew_role,contact_email,status,notes,created_by,updated_by)
            values
              (${data.eventId}::uuid,${studio.organizationId},${event.title_id},${data.memberUserId ?? null},
               ${crewName},${data.crewRole},${data.contactEmail ?? null},${data.status},${data.notes ?? null},
               ${studio.actor.userId},${studio.actor.userId})
            returning id
          `;
      if (!result[0]) throw new Error("Crew assignment could not be saved");
      await writeAudit({ actorUserId: studio.actor.userId, action: "studio.crew_assignment.saved", entityType: "bridge_studio_crew_assignment", entityId: result[0].id, metadata: { eventId: data.eventId, titleId: event.title_id, crewRole: data.crewRole, status: data.status } }, tx);
      return result;
    });
    return { id: rows[0].id };
  });

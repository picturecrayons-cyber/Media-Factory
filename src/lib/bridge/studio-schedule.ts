import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";

const eventTypes=["PRE_PRODUCTION","SHOOT_DAY","WRAP","DIT_HANDOFF","POST_PRODUCTION","DELIVERY","OTHER"] as const;
const eventStatuses=["SCHEDULED","IN_PROGRESS","COMPLETED","CANCELLED"] as const;
const createInput=z.object({
  titleId:z.string().min(8),
  eventType:z.enum(eventTypes),
  eventName:z.string().trim().min(1).max(180),
  startsAt:z.string().datetime(),
  endsAt:z.string().datetime(),
  location:z.string().trim().max(240).optional(),
  notes:z.string().trim().max(4000).optional(),
});
const updateInput=z.object({
  eventId:z.string().uuid(),
  status:z.enum(eventStatuses),
});

async function requireStudioPlanner(userId:string) {
  const actor=await requireVerifiedActor(userId);
  if(actor.internalRole || actor.accountType!=="studio" || !actor.organizationId) {
    throw new Error("Verified Studio organization access required");
  }
  const sql=await getSql();
  const rows=await sql<{membership_role:string}>`
    select membership_role from bridge_organization_memberships
    where organization_id=${actor.organizationId}::uuid
      and user_id=${actor.userId} and status='active' limit 1
  `;
  const role=rows[0]?.membership_role;
  if(!role || !["owner","admin","producer"].includes(role)) {
    throw new Error("Active Studio owner, admin or producer membership required");
  }
  return actor;
}

async function lockStudioTitle(tx:Sql,titleId:string,actor:Awaited<ReturnType<typeof requireVerifiedActor>>) {
  const member=await tx<{membership_role:string}>`
    select membership_role from bridge_organization_memberships
    where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active'
    for update
  `;
  if(!["owner","admin","producer"].includes(member[0]?.membership_role??"")) {
    throw new Error("Active Studio owner, admin or producer membership required");
  }
  const rows=await tx<{id:string;owner_account_type:string;owner_organization_id:string|null}>`
    select id,owner_account_type,owner_organization_id from bridge_titles where id=${titleId} and record_classification='PRODUCTION' and merged_into_title_id is null for update
  `;
  const title=rows[0];
  if(!title || title.owner_account_type!=="studio" || title.owner_organization_id!==actor.organizationId) {
    throw new Error("Select a title owned by your verified Studio organization");
  }
  return title;
}

export const listStudioMilestones=createServerFn({method:"GET"})
  .middleware([authMiddleware])
  .handler(async({context})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || actor.accountType!=="studio" || !actor.organizationId) {
      throw new Error("Verified Studio organization access required");
    }
    const sql=await getSql();
    const membership=await sql<{active:boolean}>`
      select exists(select 1 from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active') as active
    `;
    if(!membership[0]?.active) throw new Error("Active Studio membership required");
    const rows=await sql<{
      id:string;title_id:string;title_name:string;event_type:string;event_name:string;
      starts_at:string|Date;ends_at:string|Date;location:string|null;notes:string|null;status:string;
    }>`
      select e.id,e.title_id,t.name as title_name,e.event_type,e.event_name,
        e.starts_at,e.ends_at,e.location,e.notes,e.status
      from bridge_production_schedule_events e
      join bridge_titles t on t.id=e.title_id
      where e.organization_id=${actor.organizationId}::uuid
        and t.owner_account_type='studio' and t.owner_organization_id=e.organization_id
      order by e.starts_at asc limit 300
    `;
    return {milestones:rows.map(r=>({
      id:r.id,title_id:r.title_id,title_name:r.title_name,event_type:r.event_type,event_name:r.event_name,
      starts_at:r.starts_at instanceof Date?r.starts_at.toISOString():String(r.starts_at),
      ends_at:r.ends_at instanceof Date?r.ends_at.toISOString():String(r.ends_at),
      location:r.location,notes:r.notes,status:r.status,
    }))};
  });

export const createStudioMilestone=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(createInput)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireStudioPlanner(context.userId);
    if(new Date(data.endsAt)<=new Date(data.startsAt)) throw new Error("Event end must be after its start");
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const title=await lockStudioTitle(tx,data.titleId,actor);
      const rows=await tx<{id:string}>`
        insert into bridge_production_schedule_events
          (organization_id,title_id,event_type,event_name,starts_at,ends_at,location,notes,created_by,updated_by)
        values (${actor.organizationId}::uuid,${title.id},${data.eventType},${data.eventName},
          ${data.startsAt},${data.endsAt},${data.location??null},${data.notes??null},${actor.userId},${actor.userId})
        returning id
      `;
      const id=rows[0]?.id;
      if(!id) throw new Error("Unable to create Studio schedule event");
      await writeAudit({actorUserId:actor.userId,action:"studio.schedule_event.created",entityType:"bridge_production_schedule_event",entityId:id,metadata:{titleId:title.id,eventType:data.eventType,startsAt:data.startsAt,endsAt:data.endsAt}},tx);
      return {id,status:"SCHEDULED" as const};
    });
  });

export const updateStudioMilestone=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(updateInput)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireStudioPlanner(context.userId);
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const member=await tx<{membership_role:string}>`
        select membership_role from bridge_organization_memberships
        where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active'
        for update
      `;
      if(!["owner","admin","producer"].includes(member[0]?.membership_role??"")) {
        throw new Error("Active Studio owner, admin or producer membership required");
      }
      const rows=await tx<{id:string;title_id:string;status:string}>`
        select e.id,e.title_id,e.status from bridge_production_schedule_events e
        join bridge_titles t on t.id=e.title_id
        where e.id=${data.eventId}::uuid and e.organization_id=${actor.organizationId}::uuid
          and t.owner_account_type='studio' and t.owner_organization_id=e.organization_id
          and t.record_classification='PRODUCTION' and t.merged_into_title_id is null for update of e
      `;
      const current=rows[0];
      if(!current) throw new Error("Studio schedule event not found");
      const allowed=
        (current.status==="SCHEDULED" && ["IN_PROGRESS","COMPLETED","CANCELLED"].includes(data.status)) ||
        (current.status==="IN_PROGRESS" && ["COMPLETED","CANCELLED"].includes(data.status));
      if(data.status!==current.status && !allowed) {
        throw new Error("This schedule event cannot move from "+current.status+" to "+data.status);
      }
      if(data.status!==current.status) {
        await tx`
          update bridge_production_schedule_events set status=${data.status},updated_by=${actor.userId},updated_at=now()
          where id=${current.id}::uuid and organization_id=${actor.organizationId}::uuid
        `;
        await writeAudit({actorUserId:actor.userId,action:"studio.schedule_event.status_changed",entityType:"bridge_production_schedule_event",entityId:current.id,metadata:{titleId:current.title_id,fromStatus:current.status,toStatus:data.status}},tx);
      }
      return {updated:true as const,status:data.status};
    });
  });

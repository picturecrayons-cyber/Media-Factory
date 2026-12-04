import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";

const createInput=z.object({
  titleId:z.string().min(8),
  label:z.string().trim().min(2).max(120),
  details:z.string().trim().max(2000).default(""),
  dueAt:z.string().datetime(),
});
const updateInput=z.object({
  milestoneId:z.string().uuid(),
  label:z.string().trim().min(2).max(120).optional(),
  details:z.string().trim().max(2000).optional(),
  dueAt:z.string().datetime().optional(),
  status:z.enum(["PLANNED","IN_PROGRESS","COMPLETED","CANCELLED"]).optional(),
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
      id:string;title_id:string;title_name:string;label:string;details:string;
      due_at:string|Date;status:string;created_by:string;updated_at:string|Date;
    }>`
      select m.id,m.title_id,t.name as title_name,m.label,m.details,m.due_at,m.status,m.created_by,m.updated_at
      from bridge_studio_milestones m join bridge_titles t on t.id=m.title_id
      where m.organization_id=${actor.organizationId}::uuid
      order by m.due_at asc limit 300
    `;
    return {milestones:rows.map(r=>({...r,due_at:r.due_at instanceof Date?r.due_at.toISOString():String(r.due_at),updated_at:r.updated_at instanceof Date?r.updated_at.toISOString():String(r.updated_at)}))};
  });

export const createStudioMilestone=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(createInput)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireStudioPlanner(context.userId);
    const title=await loadTitle(data.titleId);
    if(!title || title.ownerAccountType!=="studio" || title.ownerOrganizationId!==actor.organizationId) {
      throw new Error("Select a title owned by your verified Studio organization");
    }
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const rows=await tx<{id:string}>`
        insert into bridge_studio_milestones
          (organization_id,title_id,label,details,due_at,created_by,updated_by)
        values (${actor.organizationId}::uuid,${title.id},${data.label},${data.details},${data.dueAt},${actor.userId},${actor.userId})
        returning id
      `;
      const id=rows[0]?.id;
      if(!id) throw new Error("Unable to create Studio milestone");
      await tx`
        insert into bridge_studio_milestone_events
          (milestone_id,organization_id,actor_user_id,action,from_status,to_status,note)
        values (${id}::uuid,${actor.organizationId}::uuid,${actor.userId},'CREATED',null,'PLANNED',${data.label})
      `;
      await writeAudit({actorUserId:actor.userId,action:"studio.milestone.created",entityType:"bridge_studio_milestone",entityId:id,metadata:{titleId:title.id,dueAt:data.dueAt}},tx);
      return {id,status:"PLANNED" as const};
    });
  });

export const updateStudioMilestone=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(updateInput)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireStudioPlanner(context.userId);
    if(!data.label && data.details===undefined && !data.dueAt && !data.status) {
      throw new Error("Provide at least one milestone change");
    }
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const rows=await tx<{id:string;title_id:string;status:string}>`
        select id,title_id,status from bridge_studio_milestones
        where id=${data.milestoneId}::uuid and organization_id=${actor.organizationId}::uuid for update
      `;
      const current=rows[0];
      if(!current) throw new Error("Studio milestone not found");
      const nextStatus=data.status??current.status;
      if (data.status && data.status!==current.status) {
        const allowed =
          (current.status==="PLANNED" && ["IN_PROGRESS","CANCELLED"].includes(data.status)) ||
          (current.status==="IN_PROGRESS" && ["COMPLETED","CANCELLED"].includes(data.status));
        if (!allowed) throw new Error(`Invalid milestone transition: ${current.status} → ${data.status}`);
      }
      await tx`
        update bridge_studio_milestones set
          label=coalesce(${data.label??null},label),
          details=coalesce(${data.details??null},details),
          due_at=coalesce(${data.dueAt??null}::timestamptz,due_at),
          status=${nextStatus},updated_by=${actor.userId},updated_at=now()
        where id=${current.id}::uuid and organization_id=${actor.organizationId}::uuid
      `;
      await tx`
        insert into bridge_studio_milestone_events
          (milestone_id,organization_id,actor_user_id,action,from_status,to_status,note)
        values (${current.id}::uuid,${actor.organizationId}::uuid,${actor.userId},
          ${data.status && data.status!==current.status?"STATUS_CHANGED":"UPDATED"},
          ${current.status},${nextStatus},${data.label??data.details??null})
      `;
      await writeAudit({actorUserId:actor.userId,action:"studio.milestone.updated",entityType:"bridge_studio_milestone",entityId:current.id,metadata:{fromStatus:current.status,toStatus:nextStatus}},tx);
      return {updated:true as const,status:nextStatus};
    });
  });

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";

const productionTypes=["FEATURE","SHORT","SERIES","DOCUMENTARY","OTHER"] as const;
const projectStatuses=["PRE_PRODUCTION","IN_PRODUCTION","WRAP","POST_PRODUCTION","COMPLETED","ON_HOLD"] as const;
const createInput=z.object({
  titleId:z.string().min(8),
  name:z.string().trim().min(2).max(160),
  projectCode:z.string().trim().max(80).optional(),
  productionType:z.enum(productionTypes),
  status:z.enum(projectStatuses),
  plannedStartDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  plannedEndDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  primaryLocation:z.string().trim().max(240).optional(),
});
const updateInput=z.object({projectId:z.string().uuid(),status:z.enum(projectStatuses)});

async function requireStudioProducer(userId:string){
  const actor=await requireVerifiedActor(userId);
  if(actor.internalRole || actor.accountType!=="studio" || !actor.organizationId) throw new Error("Verified Studio organization access required");
  const sql=await getSql();
  const rows=await sql<{membership_role:string}>`
    select membership_role from bridge_organization_memberships
    where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active' limit 1
  `;
  if(!["owner","admin","producer"].includes(rows[0]?.membership_role??"")) throw new Error("Active Studio owner, admin or producer membership required");
  return actor;
}
async function lockOwnedTitle(tx:Sql,titleId:string,actor:Awaited<ReturnType<typeof requireVerifiedActor>>){
  const member=await tx<{membership_role:string}>`
    select membership_role from bridge_organization_memberships
    where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active'
    for update
  `;
  if(!["owner","admin","producer"].includes(member[0]?.membership_role??"")) {
    throw new Error("Active Studio owner, admin or producer membership required");
  }
  const rows=await tx<{id:string;submission_type:string|null;record_classification:string}>`
    select id,submission_type,record_classification from bridge_titles
    where id=${titleId} and owner_account_type='studio'
      and owner_organization_id=${actor.organizationId}::uuid
      and record_classification='PRODUCTION' and merged_into_title_id is null
    for update
  `;
  if(!rows[0]) throw new Error("Select a title owned by your verified Studio organization");
  return rows[0];
}

export const listStudioProductionProjects=createServerFn({method:"GET"})
  .middleware([authMiddleware])
  .handler(async({context})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || actor.accountType!=="studio" || !actor.organizationId) throw new Error("Verified Studio organization access required");
    const sql=await getSql();
    const member=await sql<{active:boolean}>`
      select exists(select 1 from bridge_organization_memberships where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active') as active
    `;
    if(!member[0]?.active) throw new Error("Active Studio membership required");
    const rows=await sql<{
      id:string;name:string;project_code:string|null;production_type:string;status:string;
      planned_start_date:string|null;planned_end_date:string|null;primary_location:string|null;
      title_id:string|null;title_name:string|null;created_at:string|Date;
    }>`
      select p.id,p.name,p.project_code,p.production_type,p.status,p.planned_start_date,
        p.planned_end_date,p.primary_location,linked.title_id,linked.title_name,p.created_at
      from bridge_production_projects p
      left join lateral (
        select t.id as title_id,t.name as title_name
        from bridge_production_title_links l join bridge_titles t on t.id=l.title_id
        where l.production_project_id=p.id and t.owner_account_type='studio'
          and t.owner_organization_id=p.organization_id and t.record_classification='PRODUCTION'
          and t.merged_into_title_id is null order by l.created_at asc limit 1
      ) linked on true
      where p.organization_id=${actor.organizationId}::uuid
        and exists(select 1 from bridge_production_title_links l join bridge_titles t on t.id=l.title_id
          where l.production_project_id=p.id and t.owner_account_type='studio'
            and t.owner_organization_id=p.organization_id and t.record_classification='PRODUCTION'
            and t.merged_into_title_id is null)
      order by p.created_at desc limit 200
    `;
    return {projects:rows};
  });

export const listStudioProjectEligibleTitles=createServerFn({method:"GET"})
  .middleware([authMiddleware])
  .handler(async({context})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || actor.accountType!=="studio" || !actor.organizationId) throw new Error("Verified Studio organization access required");
    const sql=await getSql();
    const member=await sql<{active:boolean}>`
      select exists(select 1 from bridge_organization_memberships where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active') as active
    `;
    if(!member[0]?.active) throw new Error("Active Studio membership required");
    const rows=await sql<{id:string;name:string;submission_type:string|null}>`
      select id,name,submission_type from bridge_titles
      where owner_account_type='studio' and owner_organization_id=${actor.organizationId}::uuid
        and record_classification='PRODUCTION' and merged_into_title_id is null
      order by updated_at desc limit 200
    `;
    return {titles:rows};
  });

export const getStudioPortfolioInsights=createServerFn({method:"GET"})
  .middleware([authMiddleware])
  .handler(async({context})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || actor.accountType!=="studio" || !actor.organizationId) throw new Error("Verified Studio organization access required");
    const sql=await getSql();
    const member=await sql<{active:boolean}>`
      select exists(select 1 from bridge_organization_memberships where organization_id=${actor.organizationId}::uuid and user_id=${actor.userId} and status='active') as active
    `;
    if(!member[0]?.active) throw new Error("Active Studio membership required");
    const rows=await sql<{
      total:number;active:number;qc_review:number;rights_review:number;
      licensing_ready:number;live_or_licensed:number;
    }>`
      select count(*)::int as total,
        count(*) filter(where status not in ('DRAFT','DELIVERED'))::int as active,
        count(*) filter(where status='QC_REVIEW')::int as qc_review,
        count(*) filter(where status='RIGHTS_REVIEW')::int as rights_review,
        count(*) filter(where status='LICENSING_READY')::int as licensing_ready,
        count(*) filter(where status in ('LIVE_FOR_BUYERS','LICENSED'))::int as live_or_licensed
      from bridge_titles
      where owner_account_type='studio' and owner_organization_id=${actor.organizationId}::uuid
        and record_classification='PRODUCTION' and merged_into_title_id is null
    `;
    return rows[0]??{total:0,active:0,qc_review:0,rights_review:0,licensing_ready:0,live_or_licensed:0};
  });

export const createStudioProductionProject=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(createInput)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireStudioProducer(context.userId);
    if(data.plannedStartDate && data.plannedEndDate && data.plannedEndDate<data.plannedStartDate) throw new Error("Planned end date must be on or after the start date");
    const sql=await getSql();
    return sql.transaction(async tx=>{
      const title=await lockOwnedTitle(tx,data.titleId,actor);
      const rows=await tx<{id:string}>`
        insert into bridge_production_projects
          (organization_id,name,project_code,production_type,status,planned_start_date,planned_end_date,primary_location,created_by,updated_by)
        values (${actor.organizationId}::uuid,${data.name},${data.projectCode??null},${data.productionType},${data.status},
          ${data.plannedStartDate??null},${data.plannedEndDate??null},${data.primaryLocation??null},${actor.userId},${actor.userId})
        returning id
      `;
      const id=rows[0]?.id;
      if(!id) throw new Error("Unable to create Studio production project");
      const linkType=title.submission_type==="story_concept"?"STORY_CONCEPT_SOURCE":"FINISHED_FILM_OUTPUT";
      const existingLink=await tx<{id:string}>`
        select id from bridge_production_title_links
        where title_id=${title.id} and link_type=${linkType} limit 1
      `;
      if(existingLink.length) throw new Error("This title is already linked to a Studio production project");
      await tx`
        insert into bridge_production_title_links(production_project_id,title_id,link_type,created_by)
        values (${id}::uuid,${title.id},${linkType},${actor.userId})
      `;
      await writeAudit({actorUserId:actor.userId,action:"studio.production_project.created",entityType:"bridge_production_project",entityId:id,metadata:{titleId:title.id,productionType:data.productionType,status:data.status}},tx);
      return {id,status:data.status};
    });
  });

export const updateStudioProductionProject=createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(updateInput)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireStudioProducer(context.userId);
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
      const rows=await tx<{id:string;status:string}>`
        select p.id,p.status from bridge_production_projects p
        where p.id=${data.projectId}::uuid and p.organization_id=${actor.organizationId}::uuid
          and exists(select 1 from bridge_production_title_links l join bridge_titles t on t.id=l.title_id
            where l.production_project_id=p.id and t.owner_account_type='studio'
              and t.owner_organization_id=p.organization_id and t.record_classification='PRODUCTION'
              and t.merged_into_title_id is null)
        for update of p
      `;
      const project=rows[0];
      if(!project) throw new Error("Studio production project not found");
      const transitions:Record<string,string[]>={
        PRE_PRODUCTION:["IN_PRODUCTION","ON_HOLD"],
        IN_PRODUCTION:["WRAP","ON_HOLD"],
        WRAP:["POST_PRODUCTION","ON_HOLD"],
        POST_PRODUCTION:["COMPLETED","ON_HOLD"],
        ON_HOLD:["PRE_PRODUCTION","IN_PRODUCTION","WRAP","POST_PRODUCTION"],
        COMPLETED:[],
      };
      if(data.status!==project.status && !(transitions[project.status]??[]).includes(data.status)) throw new Error("Invalid production project status transition");
      if(data.status!==project.status){
        await tx`update bridge_production_projects set status=${data.status},updated_by=${actor.userId},updated_at=now() where id=${project.id}::uuid and organization_id=${actor.organizationId}::uuid`;
        await writeAudit({actorUserId:actor.userId,action:"studio.production_project.status_changed",entityType:"bridge_production_project",entityId:project.id,metadata:{fromStatus:project.status,toStatus:data.status}},tx);
      }
      return {updated:true as const,status:data.status};
    });
  });

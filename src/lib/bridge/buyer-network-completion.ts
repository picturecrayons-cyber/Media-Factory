import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { canAccessAdminWorkstations } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

async function requireAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canAccessAdminWorkstations(actor) || !["admin", "super_admin"].includes(actor.internalRole ?? "")) {
    throw new Error("Forbidden");
  }
  return actor;
}

const categories = ["FINISHED_FILM", "STORY_CONCEPT"] as const;
const mappingStates = ["RESEARCH_MATCH", "INTRODUCTION_PROPOSED", "INTRODUCTION_APPROVED", "DEAL_OPENED", "DECLINED"] as const;
const mappingListInput = z.object({
  buyerId: z.string().min(1).max(160).optional(),
  category: z.enum(categories).optional(),
  state: z.enum(mappingStates).optional(),
  query: z.string().max(160).default(""),
  limit: z.number().int().min(1).max(100).default(50),
});

export const listRegisteredBuyers = createServerFn({method:"GET"})
.middleware([authMiddleware]).handler(async({context})=>{
  await requireAdmin(context.userId);
  const sql=await getSql();
  const rows=await sql`
    select bp.user_id,bp.email,bp.display_name,bp.account_type,bp.organization_name,
      bp.organization_id,bp.email_verified,bp.updated_at
    from bridge_profiles bp
    where bp.account_type='buyer'
    order by bp.display_name asc
    limit 500
  `;
  const orgIds=[...new Set(rows.map((r:any)=>r.organization_id).filter(Boolean))];
  let orgs:any[]=[];
  if(orgIds.length){
    orgs=await sql`select id,name,status from bridge_organizations where id=any(${orgIds}::uuid[])`;
  }
  const orgById=new Map(orgs.map((o:any)=>[o.id,o]));
  return {buyers:rows.map((r:any)=>({...r,organization:r.organization_id?orgById.get(r.organization_id)??null:null}))};
});

export const listBuyerContentMatches = createServerFn({method:"GET"})
.middleware([authMiddleware]).validator(mappingListInput)
.handler(async({context,data})=>{
  await requireAdmin(context.userId);
  const sql=await getSql();
  const query=data.query.trim();
  const rows=await sql`
    select m.id,m.buyer_user_id,m.content_category,m.title_id,m.concept_submission_id,
      m.mapping_state,m.reason,m.evidence_url,m.created_by,m.updated_by,m.created_at,m.updated_at,
      coalesce(t.name,ct.name) as title_name,t.status as title_status,t.language,t.content_type,t.runtime_minutes,
      c.curation_status,c.genre as concept_genres,c.target_platforms,ct.name as concept_title_name,c.logline as concept_logline
    from bridge_buyer_content_mappings m
    left join bridge_titles t on m.title_id=t.id
    left join bridge_story_concept_submissions c on m.concept_submission_id=c.id
    left join bridge_titles ct on c.title_id=ct.id
    where (${data.buyerId??null}::text is null or m.buyer_user_id=${data.buyerId??null})
      and (${data.category??null}::text is null or m.content_category=${data.category??null})
      and (${data.state??null}::text is null or m.mapping_state=${data.state??null})
      and (${query}='' or coalesce(t.name,ct.name,'') ilike ${'%'+query+'%'} or coalesce(t.language,'') ilike ${'%'+query+'%'} or coalesce(c.logline,'') ilike ${'%'+query+'%'})
    order by m.updated_at desc limit ${data.limit}
  `;
  return JSON.parse(JSON.stringify({mappings:rows}));
});


export const listBuyerContentTargets = createServerFn({method:"GET"})
.middleware([authMiddleware]).handler(async({context})=>{
  await requireAdmin(context.userId);
  const sql=await getSql();
  const [films,concepts]=await Promise.all([
    sql`
      select id,name,status,language,record_classification,updated_at
      from bridge_titles
      where submission_type='finished_film'
        and record_classification<>'TEST'
        and archived_at is null and merged_into_title_id is null
      order by updated_at desc limit 300
    `,
    sql`
      select c.id,c.title_id,coalesce(nullif(t.name,''),nullif(c.logline,''),'Untitled concept') as display_name,
        c.logline,c.curation_status,c.genre,c.target_platforms,t.status as title_status,
        t.record_classification,t.updated_at
      from bridge_story_concept_submissions c
      join bridge_titles t on t.id=c.title_id
      where t.record_classification<>'TEST'
        and t.archived_at is null and t.merged_into_title_id is null
      order by c.updated_at desc limit 300
    `,
  ]);
  return JSON.parse(JSON.stringify({films,concepts}));
});

const createMappingInput=z.object({
  buyerUserId:z.string().min(1).max(160),
  contentCategory:z.enum(categories),
  titleId:z.string().min(1).max(160).optional(),
  conceptSubmissionId:z.string().uuid().optional(),
  reason:z.string().trim().min(8).max(2000),
  evidenceUrl:z.string().url().max(2048).optional(),
});
export const createBuyerContentMapping=createServerFn({method:"POST"})
.middleware([authMiddleware]).validator(createMappingInput)
.handler(async({context,data})=>{
  const actor=await requireAdmin(context.userId);
  if((data.contentCategory==="FINISHED_FILM")!==Boolean(data.titleId) ||
     (data.contentCategory==="STORY_CONCEPT")!==Boolean(data.conceptSubmissionId)) {
    throw new Error("Select exactly one canonical content reference matching the category");
  }
  const sql=await getSql();
  return sql.transaction(async(tx)=>{
    const buyer=await tx<{user_id:string}>`select user_id from bridge_profiles where user_id=${data.buyerUserId} and account_type='buyer' and email_verified=true limit 1`;
    if(!buyer[0]) throw new Error("A verified registered Buyer account is required; prospects cannot receive introductions");
    if(data.contentCategory==="FINISHED_FILM"){
      const title=await tx<{id:string;submission_type:string|null;status:string;record_classification:string;archived_at:string|null;merged_into_title_id:string|null}>`select id,submission_type,status,record_classification,archived_at,merged_into_title_id from bridge_titles where id=${data.titleId} for share`;
      if(!title[0]) throw new Error("Finished Film not found");
      if(title[0].submission_type==="story_concept") throw new Error("Concepts cannot be mapped as Finished Films");
      if(title[0].record_classification==="TEST" || title[0].archived_at || title[0].merged_into_title_id) throw new Error("Internal test, archived or merged title records cannot be mapped to Buyers");
    } else {
      const concept=await tx<{id:string;curation_status:string;title_id:string;record_classification:string;archived_at:string|null;merged_into_title_id:string|null}>`
        select c.id,c.curation_status,c.title_id,t.record_classification,t.archived_at,t.merged_into_title_id
        from bridge_story_concept_submissions c
        join bridge_titles t on t.id=c.title_id
        where c.id=${data.conceptSubmissionId}::uuid
      `;
      if(!concept[0]) throw new Error("Story / Concept submission not found");
      if(concept[0].record_classification==="TEST" || concept[0].archived_at || concept[0].merged_into_title_id) throw new Error("Internal test, archived or merged concept records cannot be mapped to Buyers");
    }
    const inserted=await tx<{id:string}>`
      insert into bridge_buyer_content_mappings(
        buyer_user_id,content_category,title_id,concept_submission_id,
        mapping_state,reason,evidence_url,created_by,updated_by
      ) values (
        ${data.buyerUserId},${data.contentCategory},${data.titleId??null},
        ${data.conceptSubmissionId??null}::uuid,'RESEARCH_MATCH',${data.reason},
        ${data.evidenceUrl??null},${actor.userId},${actor.userId}
      ) returning id
    `;
    await writeAudit({actorUserId:actor.userId,action:"buyer_content_mapping.created",entityType:"bridge_buyer_content_mapping",entityId:inserted[0].id,metadata:{buyerUserId:data.buyerUserId,contentCategory:data.contentCategory,titleId:data.titleId??null,conceptSubmissionId:data.conceptSubmissionId??null}},tx);
    return {ok:true,id:inserted[0].id,state:"RESEARCH_MATCH"};
  });
});

const updateMappingInput=z.object({
  id:z.string().uuid(),
  state:z.enum(mappingStates),
  reason:z.string().trim().min(8).max(2000),
  evidenceUrl:z.string().url().max(2048).optional(),
});
export const updateBuyerContentMapping=createServerFn({method:"POST"})
.middleware([authMiddleware]).validator(updateMappingInput)
.handler(async({context,data})=>{
  const actor=await requireAdmin(context.userId);
  const sql=await getSql();
  return sql.transaction(async(tx)=>{
    const current=await tx<{id:string;buyer_user_id:string;content_category:string;mapping_state:string;title_id:string|null;concept_submission_id:string|null}>`
      select id,buyer_user_id,content_category,mapping_state,title_id,concept_submission_id
      from bridge_buyer_content_mappings where id=${data.id}::uuid for update
    `;
    if(!current[0]) throw new Error("Mapping not found");
    if(data.state==="DEAL_OPENED"){
      throw new Error("Use the authorized existing Bridge deal workflow; this mapper cannot create or mark a deal");
    }
    if(data.state==="INTRODUCTION_APPROVED" && current[0].content_category==="STORY_CONCEPT"){
      const c=await tx<{curation_status:string}>`select curation_status from bridge_story_concept_submissions where id=${current[0].concept_submission_id}::uuid`;
      if(!c[0] || !["APPROVED","INTRODUCED_TO_BUYERS"].includes(c[0].curation_status))
        throw new Error("Story / Concept must pass its independent curation workflow before an introduction is approved");
    }
    if(data.state==="INTRODUCTION_APPROVED" && current[0].content_category==="FINISHED_FILM"){
      const t=await tx<{status:string}>`select status from bridge_titles where id=${current[0].title_id}`;
      if(!t[0] || !["LICENSING_READY","LIVE_FOR_BUYERS","IN_NEGOTIATION","LICENSED","DELIVERED"].includes(t[0].status))
        throw new Error("Finished Film must clear existing QC and rights workflows before introduction approval");
    }
    await tx`
      update bridge_buyer_content_mappings set mapping_state=${data.state},
        reason=${data.reason},evidence_url=coalesce(${data.evidenceUrl??null},evidence_url),
        updated_by=${actor.userId},updated_at=now()
      where id=${data.id}::uuid
    `;
    await writeAudit({actorUserId:actor.userId,action:"buyer_content_mapping.state_updated",entityType:"bridge_buyer_content_mapping",entityId:data.id,metadata:{from:current[0].mapping_state,to:data.state,reason:data.reason,evidenceProvided:Boolean(data.evidenceUrl)}},tx);
    return {ok:true,state:data.state};
  });
});

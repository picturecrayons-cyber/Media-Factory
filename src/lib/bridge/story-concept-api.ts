/** Story / Concept intake uses its own canonical table; it never creates a Finished Film title. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { CURATION_TRANSITIONS, type CurationStatus, type StoryConceptSubmission } from "./story-concept";

type ConceptRow = {
  id:string; working_title:string; owner_user_id:string; owner_account_type:string;
  owner_organization_id:string|null; logline:string|null; synopsis:string|null;
  treatment_url:string|null; screenplay_url:string|null; genre:string[]|null;
  estimated_budget_range:string|null; target_platforms:string[]|null;
  payment_status:string; curation_status:string; admin_notes:string|null;
  introduced_to_buyers_at:string|Date|null; created_at:string|Date; updated_at:string|Date;
};
function iso(v:string|Date|null|undefined):string|null { return v==null?null:v instanceof Date?v.toISOString():String(v); }
function mapConcept(r:ConceptRow):StoryConceptSubmission {
  return {id:r.id,title_id:null,logline:r.logline,synopsis:r.synopsis,treatment_url:r.treatment_url,
    screenplay_url:r.screenplay_url,genre:r.genre??[],estimated_budget_range:r.estimated_budget_range,
    target_platforms:r.target_platforms??[],curation_status:r.curation_status as CurationStatus,
    admin_notes:r.admin_notes,introduced_to_buyers_at:iso(r.introduced_to_buyers_at),
    created_at:iso(r.created_at)??"",updated_at:iso(r.updated_at)??""};
}
const payload=z.object({
  titleName:z.string().trim().min(1).max(160),logline:z.string().trim().min(10).max(500),
  synopsis:z.string().trim().min(40).max(8000),genre:z.array(z.string().min(1).max(40)).max(12).default([]),
  estimatedBudgetRange:z.string().max(80).optional(),targetPlatforms:z.array(z.string().min(1).max(40)).max(12).default([]),
  treatmentUrl:z.string().url().max(500).optional().or(z.literal("")),
  screenplayUrl:z.string().url().max(500).optional().or(z.literal("")),
  language:z.string().min(2).max(40).default("Malayalam"),
});
/** No submission is persisted until a server-verified paid order can be bound to it. */
export const createStoryConceptSubmission=createServerFn({method:"POST"}).middleware([authMiddleware]).validator(payload)
  .handler(async({context})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) throw new Error("Creator or Studio account required");
    throw new Error("Story / Concept payment verification is not configured. No unpaid submission has been created.");
  });

export const listMyStoryConcepts=createServerFn({method:"GET"}).middleware([authMiddleware])
  .handler(async({context})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const sql=await getSql();
    const rows=await sql<ConceptRow>`
      select * from bridge_concept_submissions
      where owner_user_id=${actor.userId}
         or (owner_account_type='studio' and owner_organization_id is not null
             and owner_organization_id=${actor.organizationId??null}::uuid
             and exists(select 1 from bridge_organization_memberships m
               where m.organization_id=bridge_concept_submissions.owner_organization_id
                 and m.user_id=${actor.userId} and m.status='active'))
      order by created_at desc limit 100
    `;
    return {concepts:rows.map(r=>({...mapConcept(r),titleName:r.working_title,paymentStatus:r.payment_status}))};
  });

async function requireCurationAdmin(userId:string) {
  const actor=await requireVerifiedActor(userId);
  if(actor.internalRole!=="admin" && actor.internalRole!=="super_admin") throw new Error("Bridge Admin access required for Story / Concept curation");
  return actor;
}
export const listPendingStoryConcepts=createServerFn({method:"GET"}).middleware([authMiddleware])
  .handler(async({context})=>{
    assertNotDevUser(context.userId); await requireCurationAdmin(context.userId);
    const sql=await getSql();
    const rows=await sql<ConceptRow>`
      select * from bridge_concept_submissions where payment_status='VERIFIED'
        and curation_status in ('PENDING','UNDER_REVIEW','APPROVED')
      order by created_at asc limit 200
    `;
    return {concepts:rows.map(r=>({...mapConcept(r),titleName:r.working_title,ownerUserId:r.owner_user_id,paymentStatus:r.payment_status}))};
  });

export const updateStoryConceptCuration=createServerFn({method:"POST"}).middleware([authMiddleware])
  .validator(z.object({id:z.string().uuid(),status:z.enum(["PENDING","UNDER_REVIEW","APPROVED","REJECTED","INTRODUCED_TO_BUYERS"]),adminNotes:z.string().max(2000).optional()}))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId); const actor=await requireCurationAdmin(context.userId); const sql=await getSql();
    return sql.transaction(async tx=>{
      const rows=await tx<ConceptRow>`select * from bridge_concept_submissions where id=${data.id}::uuid for update`;
      const current=rows[0];
      if(!current || current.payment_status!=="VERIFIED") throw new Error("Paid and verified submission not found");
      const from=current.curation_status as CurationStatus;
      if(!(CURATION_TRANSITIONS[from]??[]).includes(data.status)) throw new Error(`Invalid curation transition: ${from} → ${data.status}`);
      const updated=await tx<ConceptRow>`
        update bridge_concept_submissions set curation_status=${data.status},admin_notes=${data.adminNotes??null},updated_at=now(),
          introduced_to_buyers_at=case when ${data.status}='INTRODUCED_TO_BUYERS' then coalesce(introduced_to_buyers_at,now()) else introduced_to_buyers_at end
        where id=${data.id}::uuid and payment_status='VERIFIED' returning *
      `;
      const concept=updated[0]; if(!concept) throw new Error("Curation update failed");
      await writeAudit({actorUserId:actor.userId,action:"story_concept.curation_update",entityType:"bridge_concept_submission",
        entityId:concept.id,metadata:{from,status:data.status,paymentStatus:concept.payment_status}},tx);
      return {concept:mapConcept(concept)};
    });
  });

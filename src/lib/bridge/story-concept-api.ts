/** Story / Concept intake uses its own canonical table; it never creates a Finished Film title. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { createHash } from "node:crypto";
import { bridgeEnv } from "./env";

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
const orderPayload = payload.extend({idempotencyKey:z.string().min(12).max(80)});
const STORY_CONCEPT_FEE_PAISE = 149900;


async function createRazorpayOrder(amount:number,receipt:string,notes:Record<string,string>) {
  const keyId=bridgeEnv.razorpayKeyId(),keySecret=bridgeEnv.razorpayKeySecret();
  if(!keyId || !keySecret) throw new Error("Razorpay checkout is not configured");
  const auth=Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const response=await fetch("https://api.razorpay.com/v1/orders",{method:"POST",
    headers:{Authorization:`Basic ${auth}`,"Content-Type":"application/json"},
    body:JSON.stringify({amount,currency:"INR",receipt:receipt.slice(0,40),notes})});
  if(!response.ok) throw new Error("Razorpay order creation failed");
  return await response.json() as {id:string;amount:number;currency:string};
}

/** Create a payment-pending private draft and a server-priced Razorpay order. Only a captured, amount-matched webhook verifies it for curation. */
export const createStoryConceptOrder=createServerFn({method:"POST"}).middleware([authMiddleware]).validator(orderPayload)
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(actor.internalRole || !["independent_creator","studio"].includes(actor.accountType)) throw new Error("Creator or Studio account required");
    const keyId=bridgeEnv.razorpayKeyId(); if(!keyId || !bridgeEnv.razorpayKeySecret()) throw new Error("Razorpay checkout is not configured");
    const sql=await getSql();
    const keyHash=createHash("sha256").update(`${actor.userId}:${data.idempotencyKey}`).digest("hex");
    const submissionId=`${keyHash.slice(0,8)}-${keyHash.slice(8,12)}-4${keyHash.slice(13,16)}-a${keyHash.slice(17,20)}-${keyHash.slice(20,32)}`;
    const paymentRecordId=`sc_${keyHash.slice(0,32)}`;
    const priorConcept=await sql<{working_title:string;logline:string|null;synopsis:string|null;owner_user_id:string}>(
      "select working_title,logline,synopsis,owner_user_id from public.bridge_concept_submissions where id=$1::uuid limit 1",
      [submissionId]
    );
    if(priorConcept[0] && (priorConcept[0].owner_user_id!==actor.userId || priorConcept[0].working_title!==data.titleName || priorConcept[0].logline!==data.logline || priorConcept[0].synopsis!==data.synopsis)) {
      throw new Error("Idempotency key was already used for different Story / Concept content");
    }
    const existing=await sql<{provider_order_id:string|null;amount_paise:number;id:string}>(
      "select provider_order_id,amount_paise,id from public.bridge_payments where user_id=$1 and purpose=$2 and idempotency_key=$3 limit 1",
      [actor.userId,"story_concept_curation",data.idempotencyKey]
    );
    const fee=STORY_CONCEPT_FEE_PAISE;
    const gstRateBps=bridgeEnv.storyConceptGstRateBps();
    if(gstRateBps===undefined) throw new Error("Story / Concept GST rate is not configured by Finance");
    const tax=Math.round(fee*gstRateBps/10000);
    const total=fee+tax;
    if(existing[0]?.provider_order_id) return {orderId:existing[0].provider_order_id,amountPaise:existing[0].amount_paise,currency:"INR",keyId,submissionId};
    await sql.query(
      "insert into public.bridge_concept_submissions (id,owner_user_id,owner_account_type,owner_organization_id,working_title,logline,synopsis,language,genre,estimated_budget_range,target_platforms,treatment_url,screenplay_url,payment_amount_paise,payment_tax_paise,payment_status,curation_status) values ($1::uuid,$2,$3,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'PENDING','PENDING') on conflict (id) do nothing",
      [submissionId,actor.userId,actor.accountType,actor.accountType==="studio"?actor.organizationId:null,data.titleName,data.logline,data.synopsis,data.language,data.genre,data.estimatedBudgetRange??null,data.targetPlatforms,data.treatmentUrl||null,data.screenplayUrl||null,total,tax]
    );
    await sql.query(
      "insert into public.bridge_payments (id,user_id,title_id,purpose,provider,amount_paise,currency,status,idempotency_key) values ($1,$2,null,'story_concept_curation','razorpay',$3,'INR','created',$4) on conflict (user_id,purpose,idempotency_key) do nothing",
      [paymentRecordId,actor.userId,total,data.idempotencyKey]
    );
    const prior=await sql.query<{provider_order_id:string|null;id:string}>(
      "select provider_order_id,id from public.bridge_payments where user_id=$1 and purpose='story_concept_curation' and idempotency_key=$2 limit 1",
      [actor.userId,data.idempotencyKey]
    );
    if(prior[0]?.provider_order_id) return {orderId:prior[0].provider_order_id,amountPaise:total,currency:"INR",keyId:bridgeEnv.razorpayKeyId(),submissionId};
    const rz=await createRazorpayOrder(total,paymentRecordId,{purpose:"story_concept_curation",submissionId,userId:actor.userId});
    const linked=await sql.query<{provider_order_id:string}>(
      "update public.bridge_payments set provider_order_id=$1 where id=$2 and provider_order_id is null returning provider_order_id",
      [rz.id,prior[0]?.id??paymentRecordId]
    );
    const finalOrder=linked[0]?.provider_order_id??(await sql.query<{provider_order_id:string}>(
      "select provider_order_id from public.bridge_payments where id=$1",[prior[0]?.id??paymentRecordId]
    ))[0]?.provider_order_id;
    if(!finalOrder) throw new Error("Razorpay order could not be bound to the payment record");
    await sql.query("update public.bridge_concept_submissions set payment_order_id=$1,payment_amount_paise=$2,payment_tax_paise=$3,updated_at=now() where id=$4::uuid and owner_user_id=$5",[finalOrder,total,tax,submissionId,actor.userId]);
    await writeAudit({actorUserId:actor.userId,action:"story_concept.payment_order_created",entityType:"bridge_concept_submission",entityId:submissionId,metadata:{orderId:rz.id,feePaise:fee,taxPaise:tax,totalPaise:total}});
    return {orderId:finalOrder,amountPaise:total,currency:"INR",keyId,submissionId};
  });

export const verifyStoryConceptPayment=createServerFn({method:"POST"}).middleware([authMiddleware])
  .validator(z.object({orderId:z.string().min(4),paymentId:z.string().min(4),signature:z.string().min(8)}))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const {verifyRazorpaySignature,paymentVerifyBody}=await import("./razorpay-crypto");
    const secret=bridgeEnv.razorpayKeySecret(); if(!secret) throw new Error("Razorpay is not configured");
    if(!verifyRazorpaySignature({secret,body:paymentVerifyBody(data.orderId,data.paymentId),signature:data.signature})) throw new Error("Invalid payment signature");
    const {grantFromCapturedPayment}=await import("./payments");
    const result=await grantFromCapturedPayment({orderId:data.orderId,paymentId:data.paymentId,actorUserId:actor.userId});
    return {...result,verified:true};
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

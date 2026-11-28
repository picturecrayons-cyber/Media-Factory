import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canManageTitleLegalEvidence, canReadTitleLegalEvidence, canReviewTitleLegalEvidence } from "./title-legal-evidence-policy";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const TYPES = ["DISTRIBUTION_AGREEMENT","CHAIN_OF_TITLE","AUTHORIZATION_LETTER","RIGHTS_AGREEMENT","OTHER"] as const;
const MIME = ["application/pdf","image/jpeg","image/png"] as const;
const MAX_BYTES = 40 * 1024 * 1024;
const UPLOADABLE_STATUSES = ["DRAFT", "UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"] as const;
function safeName(value: string) {
  return value.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g,"_").replace(/^\.+/,"").slice(0,80) || "evidence";
}

async function event(sql: Awaited<ReturnType<typeof getSql>>, evidenceId: string, titleId: string, actorId: string, action: string, note?: string, metadata: Record<string,unknown> = {}) {
  await sql`insert into bridge_title_legal_evidence_events(evidence_id,title_id,actor_user_id,action,note,metadata)
    values (${evidenceId},${titleId},${actorId},${action},${note ?? null},${JSON.stringify(metadata)})`;
}
export const requestTitleLegalEvidenceUpload = createServerFn({method:"POST"})
 .middleware([authMiddleware])
 .validator(z.object({titleId:z.string().min(8).max(128),evidenceType:z.enum(TYPES),fileName:z.string().trim().min(1).max(120),contentType:z.enum(MIME),byteSize:z.number().int().positive().max(MAX_BYTES)}))
 .handler(async ({context,data})=>{
   assertNotDevUser(context.userId);
   const actor=await requireVerifiedActor(context.userId);
   const title=await loadTitle(data.titleId);
   if(!title || !canManageTitleLegalEvidence(actor,title)) throw new Error("Forbidden");
   if(!UPLOADABLE_STATUSES.includes(title.status as (typeof UPLOADABLE_STATUSES)[number])) throw new Error("Legal evidence uploads are closed for this title status.");
   const id=randomUUID(), fileName=safeName(data.fileName);
   const key=`bridge/private-legal-evidence/${title.id}/${id}-${fileName}`;
   const {signUpload}=await import("./oci-object-storage.server");
   const signed=await signUpload({key,contentType:data.contentType,expiresIn:900});
   const sql=await getSql();
   await sql`insert into bridge_title_legal_evidence(id,title_id,evidence_type,file_name,content_type,byte_size,object_key,uploaded_by)
     values(${id},${title.id},${data.evidenceType},${fileName},${data.contentType},${data.byteSize},${key},${actor.userId})`;
   await event(sql,id,title.id,actor.userId,"UPLOAD_REQUESTED",undefined,{evidenceType:data.evidenceType});
   await writeAudit({actorUserId:actor.userId,action:"title.legal_evidence.upload_requested",entityType:"bridge_title_legal_evidence",entityId:id,metadata:{titleId:title.id,evidenceType:data.evidenceType}});
   return {evidenceId:id,uploadUrl:signed.url,method:"PUT" as const,expiresInSeconds:900,requiredHeader:{"Content-Type":data.contentType}};
 });
export const confirmTitleLegalEvidenceUpload=createServerFn({method:"POST"})
 .middleware([authMiddleware])
 .validator(z.object({titleId:z.string().min(8),evidenceId:z.string().uuid()}))
 .handler(async({context,data})=>{
   assertNotDevUser(context.userId);
   const actor=await requireVerifiedActor(context.userId), title=await loadTitle(data.titleId);
   if(!title || !canManageTitleLegalEvidence(actor,title)) throw new Error("Forbidden");
   if(!UPLOADABLE_STATUSES.includes(title.status as (typeof UPLOADABLE_STATUSES)[number])) throw new Error("Evidence confirmation is closed for this title status.");
   const sql=await getSql();
   const rows=await sql<{id:string;object_key:string;content_type:string;byte_size:number;upload_status:string;uploaded_by:string}>`select id,object_key,content_type,byte_size,upload_status,uploaded_by from bridge_title_legal_evidence where id=${data.evidenceId} and title_id=${title.id} limit 1`;
   const row=rows[0];
   if(!row || (row.uploaded_by!==actor.userId && actor.internalRole!=="legal_reviewer" && actor.internalRole!=="super_admin")) throw new Error("Not found");
   if(row.upload_status==="VERIFIED") return {evidenceId:row.id,verified:true as const};
   const {verifyObject,sealVerifiedObject}=await import("./oci-object-storage.server");
   const source=await verifyObject(row.object_key,row.content_type);
   if(source.byteSize!==Number(row.byte_size) || !source.etag) throw new Error("Uploaded evidence size or ETag does not match.");
   const sealedKey=`${row.object_key}.verified/${row.id}`;
   const sealed=await sealVerifiedObject(row.object_key,sealedKey,source.etag);
   if(sealed.byteSize!==source.byteSize || !sealed.etag || sealed.contentType!==row.content_type) throw new Error("Sealed evidence object failed verification.");
   const saved=await sql`update bridge_title_legal_evidence set object_key=${sealedKey},object_etag=${sealed.etag},upload_status='VERIFIED',verified_at=now(),updated_at=now()
     where id=${row.id} and upload_status='PENDING_UPLOAD' returning id`;
   if(!saved[0]) throw new Error("Evidence state changed; refresh and retry.");
   await event(sql,row.id,title.id,actor.userId,"UPLOAD_VERIFIED",undefined,{byteSize:sealed.byteSize});
   await writeAudit({actorUserId:actor.userId,action:"title.legal_evidence.upload_verified",entityType:"bridge_title_legal_evidence",entityId:row.id,metadata:{titleId:title.id}});
   return {evidenceId:row.id,verified:true as const};
 });
export const listTitleLegalEvidence=createServerFn({method:"GET"})
 .middleware([authMiddleware])
 .validator(z.object({titleId:z.string().min(8)}))
 .handler(async({context,data})=>{
   assertNotDevUser(context.userId);
   const actor=await requireVerifiedActor(context.userId),title=await loadTitle(data.titleId);
   if(!title || !canReadTitleLegalEvidence(actor,title)) throw new Error("Not found");
   const sql=await getSql();
   const rows=await sql<{id:string;rights_grant_id:string|null;evidence_type:string;file_name:string;content_type:string;byte_size:number;upload_status:string;review_status:string;review_note:string|null;reviewed_at:string|Date|null;created_at:string|Date}>`select id,rights_grant_id,evidence_type,file_name,content_type,byte_size,upload_status,review_status,review_note,reviewed_at,created_at from bridge_title_legal_evidence where title_id=${title.id} order by created_at desc`;
   return {evidence:rows.map(r=>({...r,byte_size:Number(r.byte_size),reviewed_at:r.reviewed_at?new Date(r.reviewed_at).toISOString():null,created_at:new Date(r.created_at).toISOString()}))};
 });
export const downloadTitleLegalEvidence=createServerFn({method:"POST"})
 .middleware([authMiddleware])
 .validator(z.object({titleId:z.string().min(8),evidenceId:z.string().uuid()}))
 .handler(async({context,data})=>{
   assertNotDevUser(context.userId);
   const actor=await requireVerifiedActor(context.userId),title=await loadTitle(data.titleId);
   if(!title || !canReadTitleLegalEvidence(actor,title)) throw new Error("Not found");
   const sql=await getSql();
   const rows=await sql<{object_key:string;upload_status:string}>`select object_key,upload_status from bridge_title_legal_evidence where id=${data.evidenceId} and title_id=${title.id} limit 1`;
   if(!rows[0] || rows[0].upload_status!=="VERIFIED") throw new Error("Evidence not available.");
   const {signDownload}=await import("./oci-object-storage.server");
   const signed=await signDownload({key:rows[0].object_key,expiresIn:180});
   await event(sql,data.evidenceId,title.id,actor.userId,"DOCUMENT_DOWNLOADED");
   await writeAudit({actorUserId:actor.userId,action:"title.legal_evidence.downloaded",entityType:"bridge_title_legal_evidence",entityId:data.evidenceId,metadata:{titleId:title.id}});
   return {url:signed.url,expiresInSeconds:180};
 });
export const reviewTitleLegalEvidence=createServerFn({method:"POST"})
 .middleware([authMiddleware])
 .validator(z.object({titleId:z.string().min(8),evidenceId:z.string().uuid(),grantId:z.string().uuid(),decision:z.enum(["ACCEPT","REJECT"]),note:z.string().trim().min(8).max(2000)}))
 .handler(async({context,data})=>{
   assertNotDevUser(context.userId);
   const actor=await requireVerifiedActor(context.userId);
   if(!canReviewTitleLegalEvidence(actor)) throw new Error("Verified Legal Reviewer access required.");
   const title=await loadTitle(data.titleId);
   if(!title || title.status!=="RIGHTS_REVIEW") throw new Error("Title must be in Rights Review.");
   const sql=await getSql();
   await sql.transaction(async (tx) => {
     const lockedTitle=await tx<{status:string}>`select status from bridge_titles where id=${title.id} for update`;
     if(!lockedTitle[0] || lockedTitle[0].status!=="RIGHTS_REVIEW") throw new Error("Title is no longer in Rights Review.");
     const grants=await tx<{id:string;status:string}>`select id,status from bridge_rights_grants where id=${data.grantId} and title_id=${title.id} for update`;
     if(!grants[0] || grants[0].status!=="DRAFT") throw new Error("Select a current DRAFT rights grant for this document.");
     const rows=await tx<{id:string;upload_status:string;review_status:string;uploaded_by:string}>`select id,upload_status,review_status,uploaded_by from bridge_title_legal_evidence where id=${data.evidenceId} and title_id=${title.id} for update`;
     if(!rows[0] || rows[0].upload_status!=="VERIFIED") throw new Error("Only verified uploaded documents can be reviewed.");
     if(rows[0].review_status!=="PENDING_REVIEW") throw new Error("This document already has a Legal decision; request a new upload for reconsideration.");
     if(rows[0].uploaded_by===actor.userId) throw new Error("A reviewer cannot review a document they uploaded. Use a different verified reviewer.");
     await tx`update bridge_title_legal_evidence set rights_grant_id=${data.grantId},review_status=${data.decision==="ACCEPT"?"ACCEPTED":"REJECTED"},reviewed_by=${actor.userId},reviewed_at=now(),review_note=${data.note},updated_at=now() where id=${data.evidenceId}`;
     await tx`insert into bridge_title_legal_evidence_events(evidence_id,title_id,actor_user_id,action,note)
       values(${data.evidenceId},${title.id},${actor.userId},${data.decision==="ACCEPT"?"DOCUMENT_ACCEPTED":"DOCUMENT_REJECTED"},${data.note})`;
     await tx`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
       values(${actor.userId},${"title.legal_evidence."+data.decision.toLowerCase()},'bridge_title_legal_evidence',${data.evidenceId},${JSON.stringify({titleId:title.id,grantId:data.grantId})}::jsonb)`;
   });
   return {reviewStatus:data.decision==="ACCEPT"?"ACCEPTED" as const:"REJECTED" as const};
 });

export const saveOwnerRightsReferences=createServerFn({method:"POST"})
 .middleware([authMiddleware])
 .validator(z.object({
   titleId:z.string().min(8).max(128),
   grantId:z.string().uuid(),
   agreementReference:z.string().trim().min(3).max(160),
   ownershipReference:z.string().trim().min(3).max(160),
 }))
 .handler(async({context,data})=>{
   assertNotDevUser(context.userId);
   const actor=await requireVerifiedActor(context.userId);
   const title=await loadTitle(data.titleId);
   if(!title || actor.internalRole || !canManageTitleLegalEvidence(actor,title))
     throw new Error("Only the verified title owner or Studio owner can submit rights references.");
   const sql=await getSql();
   const updated=await sql<{id:string}>\`update bridge_rights_grants
     set evidence=case
       when jsonb_typeof(evidence)='array' and jsonb_array_length(evidence)>0
         then jsonb_set(evidence,'{0}',coalesce(evidence->0,'{}'::jsonb) ||
           jsonb_build_object('agreementReference',${data.agreementReference},'ownershipReference',${data.ownershipReference}),true)
       else jsonb_build_array(jsonb_build_object('agreementReference',${data.agreementReference},'ownershipReference',${data.ownershipReference}))
     end,
     updated_at=now()
     where id=${data.grantId} and title_id=${title.id} and status='DRAFT'
     returning id\`;
   if(!updated[0]) throw new Error("That DRAFT rights grant was not found for this title. Refresh and select the exact grant again.");
   await writeAudit({actorUserId:actor.userId,action:"title.rights_references.submitted",entityType:"bridge_rights_grant",entityId:data.grantId,metadata:{titleId:title.id}});
   return {grantId:updated[0].id,saved:true as const};
 });

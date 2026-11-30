import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { assertPermission, canOperateOnTitle, canReadLegalReviewData } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";

const DOCUMENT_TYPES = ["OWNERSHIP_AGREEMENT","DISTRIBUTION_AGREEMENT","CHAIN_OF_TITLE","AUTHORIZATION_LETTER"] as const;
const MIME_TYPES = ["application/pdf","image/jpeg","image/png"] as const;
const MAX_BYTES = 25 * 1024 * 1024;
const safeName = (value: string) =>
  value.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g,"_").replace(/^\.+/,"").slice(0,120) || "evidence";

async function appendEvent(sql: Awaited<ReturnType<typeof getSql>>, documentId: string, titleId: string, actorId: string, action: "UPLOAD_REQUESTED"|"UPLOAD_VERIFIED"|"UPLOAD_REJECTED"|"SIGNED_DOWNLOAD_ISSUED", metadata: Record<string,unknown> = {}) {
  await sql`insert into bridge_legal_evidence_events(document_id,title_id,actor_user_id,action,metadata)
    values (${documentId},${titleId},${actorId},${action},${JSON.stringify(metadata)}::jsonb)`;
}

function canSubmit(actor: Awaited<ReturnType<typeof requireVerifiedActor>>, title: NonNullable<Awaited<ReturnType<typeof loadTitle>>>) {
  if (!actor.emailVerified) return false;
  if (actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin") return true;
  return canOperateOnTitle(actor,title,"title.update_own",null);
}

export const requestLegalEvidenceUpload = createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(z.object({
    titleId:z.string().min(8).max(128),
    grantId:z.string().uuid(),
    documentType:z.enum(DOCUMENT_TYPES),
    fileName:z.string().trim().min(1).max(160),
    contentType:z.enum(MIME_TYPES),
    byteSize:z.number().int().positive().max(MAX_BYTES),
  }))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const title=await loadTitle(data.titleId);
    if(!title || !canSubmit(actor,title)) throw new Error("Forbidden");
    if(!["DRAFT","UPLOADING","PREPARING","QC_REVIEW","RIGHTS_REVIEW"].includes(title.status))
      throw new Error("Legal evidence upload is closed for this title status.");
    const sql=await getSql();
    const grants=await sql<{id:string;status:string}>`select id,status from bridge_rights_grants where id=${data.grantId} and title_id=${title.id} limit 1`;
    if(!grants[0] || grants[0].status!=="DRAFT") throw new Error("A current DRAFT rights grant for this title is required.");
    const id=randomUUID();
    const fileName=safeName(data.fileName);
    const key=`bridge/private-legal-evidence/${title.id}/${data.grantId}/${id}-${fileName}`;
    const {signUpload}=await import("./oci-object-storage.server");
    const signed=await signUpload({key,contentType:data.contentType,expiresIn:900});
    await sql`insert into bridge_legal_evidence_documents
      (id,title_id,rights_grant_id,submitted_by,document_type,file_name,object_key,content_type,expected_byte_size,status)
      values(${id},${title.id},${data.grantId},${actor.userId},${data.documentType},${fileName},${key},${data.contentType},${data.byteSize},'PENDING_UPLOAD')`;
    await appendEvent(sql,id,title.id,actor.userId,"UPLOAD_REQUESTED",{documentType:data.documentType,grantId:data.grantId});
    await writeAudit({actorUserId:actor.userId,action:"title.legal_evidence.upload_requested",entityType:"bridge_legal_evidence_documents",entityId:id,metadata:{titleId:title.id,grantId:data.grantId,documentType:data.documentType}});
    return {documentId:id,uploadUrl:signed.url,method:"PUT" as const,expiresInSeconds:900,requiredHeaders:{"Content-Type":data.contentType}};
  });

export const confirmLegalEvidenceUpload = createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(z.object({titleId:z.string().min(8),documentId:z.string().uuid(),sha256:z.string().regex(/^[a-f0-9]{64}$/i)}))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    const title=await loadTitle(data.titleId);
    if(!title || !canSubmit(actor,title)) throw new Error("Forbidden");
    const sql=await getSql();
    const rows=await sql<{id:string;object_key:string;content_type:string;expected_byte_size:number;status:string;submitted_by:string;rights_grant_id:string}>`
      select id,object_key,content_type,expected_byte_size,status,submitted_by,rights_grant_id
      from bridge_legal_evidence_documents where id=${data.documentId} and title_id=${title.id} limit 1`;
    const row=rows[0];
    if(!row || (row.submitted_by!==actor.userId && actor.internalRole!=="legal_reviewer" && actor.internalRole!=="super_admin"))
      throw new Error("Evidence document not found.");
    if(row.status==="UPLOAD_VERIFIED") return {documentId:row.id,verified:true as const};
    if(row.status!=="PENDING_UPLOAD") throw new Error("Evidence upload is not pending.");
    const {verifyObjectSha256,sealVerifiedObject}=await import("./oci-object-storage.server");
    const source=await verifyObjectSha256(row.object_key,data.sha256,Number(row.expected_byte_size));
    if(!source.etag) throw new Error("OCI did not return an object ETag.");
    const sealedKey=`${row.object_key}.verified/${row.id}`;
    const sealed=await sealVerifiedObject(row.object_key,sealedKey,source.etag);
    const confirmed=await verifyObjectSha256(sealedKey,data.sha256,Number(row.expected_byte_size));
    if(!confirmed.verified || confirmed.byteSize!==Number(row.expected_byte_size) || !confirmed.etag)
      throw new Error("Sealed legal evidence object failed checksum verification.");
    const updated=await sql`update bridge_legal_evidence_documents
      set object_key=${sealedKey},byte_size=${confirmed.byteSize},etag=${confirmed.etag},
          checksum_sha256=${confirmed.sha256},status='UPLOAD_VERIFIED',
          confirmed_by=${actor.userId},verified_at=now()
      where id=${row.id} and title_id=${title.id} and status='PENDING_UPLOAD'
      returning id`;
    if(!updated[0]) throw new Error("Evidence upload state changed; refresh and retry.");
    await appendEvent(sql,row.id,title.id,actor.userId,"UPLOAD_VERIFIED",{grantId:row.rights_grant_id,byteSize:confirmed.byteSize,sha256:confirmed.sha256});
    await writeAudit({actorUserId:actor.userId,action:"title.legal_evidence.upload_verified",entityType:"bridge_legal_evidence_documents",entityId:row.id,metadata:{titleId:title.id,grantId:row.rights_grant_id}});
    return {documentId:row.id,verified:true as const};
  });

export const reviewLegalEvidenceDocument = createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(z.object({titleId:z.string().min(8),documentId:z.string().uuid(),grantId:z.string().uuid(),decision:z.enum(["ACCEPT","REJECT"]),note:z.string().trim().min(8).max(2000)}))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    assertPermission(actor,"title.rights_review");
    if(actor.internalRole!=="legal_reviewer" && actor.internalRole!=="super_admin") throw new Error("Legal Reviewer authorization required.");
    const title=await loadTitle(data.titleId);
    if(!title || title.status!=="RIGHTS_REVIEW") throw new Error("Title must be in Rights Review.");
    const sql=await getSql();
    return sql.transaction(async(tx)=>{
      const locked=await tx<{status:string}>`select status from bridge_titles where id=${title.id} for update`;
      if(locked[0]?.status!=="RIGHTS_REVIEW") throw new Error("Title is no longer in Rights Review.");
      const grants=await tx<{id:string;status:string}>`select id,status from bridge_rights_grants where id=${data.grantId} and title_id=${title.id} for update`;
      if(!grants[0] || grants[0].status!=="DRAFT") throw new Error("Select the matching DRAFT rights grant.");
      const docs=await tx<{id:string;status:string;submitted_by:string;document_type:string;checksum_sha256:string;object_key:string;byte_size:number}>`
        select id,status,submitted_by,document_type,checksum_sha256,object_key,byte_size
        from bridge_legal_evidence_documents
        where id=${data.documentId} and title_id=${title.id} and rights_grant_id=${data.grantId}
        for update`;
      const doc=docs[0];
      if(!doc || doc.status!=="UPLOAD_VERIFIED" || !doc.checksum_sha256) throw new Error("Only checksum-verified documents for this exact grant can be reviewed.");
      if(doc.submitted_by===actor.userId) throw new Error("A reviewer cannot approve their own uploaded document.");
      const evidenceType = doc.document_type==="CHAIN_OF_TITLE" ? "OWNERSHIP_CHAIN"
        : doc.document_type==="AUTHORIZATION_LETTER" ? "SIGNATORY_AUTHORITY"
        : "EXECUTED_AGREEMENT";
      const assetType=`LEGAL_EVIDENCE_${evidenceType}`;
      const asset=await tx<{id:string}>`
        insert into bridge_asset_versions(title_id,asset_group,asset_type,version,s3_key,checksum_sha256,byte_size,processing_state,created_by)
        select ${title.id},'DOCUMENT',${assetType},
          coalesce(max(version),0)+1,${doc.object_key},${doc.checksum_sha256},${doc.byte_size},'PASSED',${actor.userId}
        from bridge_asset_versions where title_id=${title.id} and asset_type=${assetType}
        returning id`;
      const status=data.decision==="ACCEPT" ? "VERIFIED" : "REJECTED";
      const inserted=await tx<{id:string}>`
        insert into bridge_rights_evidence
          (title_id,rights_grant_id,evidence_type,asset_version_id,checksum_sha256,submitted_by,status,reviewed_by,reviewed_at,review_note,legal_evidence_document_id)
        values(${title.id},${data.grantId},${evidenceType},${asset[0].id},${doc.checksum_sha256},${doc.submitted_by},
          ${status},${actor.userId},now(),${data.note},${doc.id})
        returning id`;
      await writeAudit({actorUserId:actor.userId,action:`title.legal_evidence.review_${data.decision.toLowerCase()}`,entityType:"bridge_rights_evidence",entityId:inserted[0].id,metadata:{titleId:title.id,grantId:data.grantId,documentId:doc.id,evidenceType}},tx);
      return {evidenceId:inserted[0].id,status};
    });
  });

export const listLegalEvidenceDocuments = createServerFn({method:"GET"})
  .middleware([authMiddleware])
  .validator(z.object({titleId:z.string().min(8),grantId:z.string().uuid().optional()}))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(!canReadLegalReviewData(actor)) throw new Error("Forbidden");
    const title=await loadTitle(data.titleId);
    if(!title) throw new Error("Not found");
    const sql=await getSql();
    const rows=await sql<{
      id:string;rights_grant_id:string;document_type:string;file_name:string;content_type:string;
      expected_byte_size:number;byte_size:number|null;checksum_sha256:string|null;status:string;
      submitted_by:string;confirmed_by:string|null;verified_at:string|Date|null;created_at:string|Date;
    }>`select id,rights_grant_id,document_type,file_name,content_type,expected_byte_size,byte_size,
      checksum_sha256,status,submitted_by,confirmed_by,verified_at,created_at
      from bridge_legal_evidence_documents
      where title_id=${title.id} and (${data.grantId ?? null}::uuid is null or rights_grant_id=${data.grantId ?? null}::uuid)
      order by created_at desc`;
    return {documents:rows.map(row=>({...row,expected_byte_size:Number(row.expected_byte_size),byte_size:row.byte_size===null?null:Number(row.byte_size),verified_at:row.verified_at?new Date(row.verified_at).toISOString():null,created_at:new Date(row.created_at).toISOString()}))};
  });

export const downloadLegalEvidenceDocument = createServerFn({method:"POST"})
  .middleware([authMiddleware])
  .validator(z.object({titleId:z.string().min(8),documentId:z.string().uuid()}))
  .handler(async({context,data})=>{
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    if(!canReadLegalReviewData(actor)) throw new Error("Forbidden");
    const title=await loadTitle(data.titleId);
    if(!title) throw new Error("Not found");
    const sql=await getSql();
    const rows=await sql<{object_key:string;status:string}>`
      select object_key,status from bridge_legal_evidence_documents
      where id=${data.documentId} and title_id=${title.id} limit 1`;
    if(!rows[0] || rows[0].status!=="UPLOAD_VERIFIED") throw new Error("Evidence is not available.");
    const {signDownload}=await import("./oci-object-storage.server");
    const signed=await signDownload({key:rows[0].object_key,expiresIn:180});
    await appendEvent(sql,data.documentId,title.id,actor.userId,"SIGNED_DOWNLOAD_ISSUED",{expiresInSeconds:180});
    return {url:signed.url,expiresInSeconds:180};
  });

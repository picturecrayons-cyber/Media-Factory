import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  listLegalOpportunityAgreements,
  reviewOpportunityAgreementLegal,
  listOpportunitySourceClearanceQueue,
  reviewOpportunitySourceClearance,
} from "@/lib/bridge/opportunity-negotiation";

export function OpportunityLegalReviewDesk() {
  const qc=useQueryClient();
  const agreementKey=["bridge-legal-opportunity-agreements"] as const;
  const sourceKey=["bridge-legal-source-clearance"] as const;
  const agreementQ=useQuery({queryKey:agreementKey,queryFn:()=>listLegalOpportunityAgreements(),retry:1});
  const sourceQ=useQuery({queryKey:sourceKey,queryFn:()=>listOpportunitySourceClearanceQueue(),retry:1});
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [documentHashes,setDocumentHashes]=useState<Record<string,string>>({});
  const [documentSizes,setDocumentSizes]=useState<Record<string,string>>({});
  const [sourceEvidence,setSourceEvidence]=useState<Record<string,string>>({});
  const [rightsDecisions,setRightsDecisions]=useState<Record<string,"APPROVED"|"REJECTED">>({});
  const [legalDecisions,setLegalDecisions]=useState<Record<string,"APPROVED"|"REJECTED">>({});
  const [sourceHashes,setSourceHashes]=useState<Record<string,string>>({});
  const [sourceSizes,setSourceSizes]=useState<Record<string,string>>({});
  const [sourceNotes,setSourceNotes]=useState<Record<string,string>>({});
  const agreementReview=useMutation({
    mutationFn:({agreementId,decision,note}:{agreementId:string;decision:"APPROVED"|"REJECTED";note:string})=>
      reviewOpportunityAgreementLegal({data:{agreementId,decision,note,documentSha256:documentHashes[agreementId],documentByteSize:Number(documentSizes[agreementId])}}),
    onSuccess:(_result,variables)=>{toast("Independent Legal decision recorded");setNotes((current)=>({...current,[variables.agreementId]:""}));void qc.invalidateQueries({queryKey:agreementKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Legal review failed"),
  });
  const sourceReview=useMutation({
    mutationFn:({opportunityId,rightsStatus,legalStatus,evidenceReference,note}:{opportunityId:string;rightsStatus:"APPROVED"|"REJECTED";legalStatus:"APPROVED"|"REJECTED";evidenceReference:string;note:string})=>
      reviewOpportunitySourceClearance({data:{opportunityId,rightsStatus,legalStatus,evidenceReference,evidenceSha256:sourceHashes[opportunityId],evidenceByteSize:Number(sourceSizes[opportunityId]),note}}),
    onSuccess:()=>{toast("Story / Concept rights and Legal clearance recorded");void qc.invalidateQueries({queryKey:sourceKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Source clearance failed"),
  });
  if(agreementQ.isPending||sourceQ.isPending)return <p className="text-sm text-muted">Loading Legal review queues…</p>;
  if(agreementQ.isError||sourceQ.isError)return <p role="alert" className="text-sm text-accent">Legal review queue unavailable. {agreementQ.error?.message??sourceQ.error?.message}</p>;
  const agreements=agreementQ.data?.agreements??[];
  const sourceRows=sourceQ.data?.opportunities??[];
  return <section className="space-y-8">
    <header><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Restricted Legal review</p><h2 className="mt-1 font-display text-2xl font-semibold">Commercial agreements</h2><p className="mt-2 text-sm text-muted">Only Legal Reviewer and Super Admin permissions can load agreement reviews. Review is independent from the agreement creator and title owner.</p></header>
    {!agreements.length?<p className="rounded-sm border border-dashed border-line p-4 text-sm text-muted">No commercial agreements are waiting for Legal review.</p>:agreements.map((row)=><article key={row.id} className="space-y-3 rounded-sm border border-line p-4">
      <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">{row.title_name}</h3><p className="text-xs text-muted">Agreement v{row.version} · Owner {row.owner_user_id}</p></div><span className="rounded-sm border border-line px-2 py-1 text-xs">{row.agreement_status}</span></div>
      <div className="rounded-sm bg-surface p-3"><p className="text-xs font-semibold">Proposed agreement terms</p><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-xs text-muted">{JSON.stringify(row.terms,null,2)}</pre></div>
      {row.document_reference?<p className="text-xs text-muted">Private document reference: {row.document_reference}. Verify the stored document in the approved evidence workflow; do not expose a public URL.</p>:<p className="text-xs text-accent">BLOCKED — No agreement document reference supplied.</p>}
      <label className="block text-xs font-medium">Document SHA-256</label>
      <input value={documentHashes[row.id]??""} onChange={(event)=>setDocumentHashes((current)=>({...current,[row.id]:event.target.value}))} className="w-full rounded-sm border border-line bg-transparent p-2 text-xs font-mono" placeholder="64-character lowercase SHA-256"/>
      <label className="block text-xs font-medium">Document byte size</label>
      <input inputMode="numeric" value={documentSizes[row.id]??""} onChange={(event)=>setDocumentSizes((current)=>({...current,[row.id]:event.target.value}))} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Verified byte size"/>
      <label className="block text-xs font-medium">Legal review note (minimum 8 characters)</label>
      <textarea value={notes[row.id]??""} onChange={(event)=>setNotes((current)=>({...current,[row.id]:event.target.value}))} rows={3} maxLength={4000} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Record the legal basis for approval or rejection"/>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!row.document_reference||!(/^[a-f0-9]{64}$/.test(documentHashes[row.id]??""))||!(Number(documentSizes[row.id])>0)||!row.document_reference||!(/^[a-f0-9]{64}$/.test(documentHashes[row.id]??""))||!(Number(documentSizes[row.id])>0)||!notes[row.id]?.trim()||notes[row.id].trim().length<8||agreementReview.isPending} onClick={()=>agreementReview.mutate({agreementId:row.id,decision:"APPROVED",note:notes[row.id].trim(),documentSha256:documentHashes[row.id],documentByteSize:Number(documentSizes[row.id])})} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Approve Legal</button>
        <button type="button" disabled={!notes[row.id]?.trim()||notes[row.id].trim().length<8||agreementReview.isPending} onClick={()=>agreementReview.mutate({agreementId:row.id,decision:"REJECTED",note:notes[row.id].trim(),documentSha256:documentHashes[row.id]||undefined,documentByteSize:Number(documentSizes[row.id])||undefined})} className="rounded-sm border border-line px-3 py-2 text-sm">Reject</button>
      </div>
    </article>)}
    <div className="space-y-4 border-t border-line pt-6">
      <header><h3 className="font-display text-xl font-semibold">Story / Concept source clearance</h3><p className="text-xs text-muted">Rights and Legal clearance must be recorded by a Legal Reviewer before a Story / Concept opportunity can be published. Super Admin cannot bypass this decision.</p></header>
      {!sourceRows.length?<p className="rounded-sm border border-dashed border-line p-4 text-sm text-muted">No curated Story / Concept opportunities are awaiting source clearance.</p>:sourceRows.map((row)=><article key={row.id} className="space-y-3 rounded-sm border border-line p-4">
        <div className="flex flex-wrap justify-between gap-2"><strong>{row.title_name}</strong><span className="text-xs text-muted">{row.curation_status}</span></div>
        <p className="text-xs text-muted">Owner {row.owner_user_id} · Latest rights {row.rights_status??"NOT REVIEWED"} · Legal {row.legal_status??"NOT REVIEWED"}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium">Rights clearance
            <select value={rightsDecisions[row.id]??"REJECTED"} onChange={(event)=>setRightsDecisions((current)=>({...current,[row.id]:event.target.value as "APPROVED"|"REJECTED"}))} className="mt-1 w-full rounded-sm border border-line bg-transparent p-2 text-sm"><option value="APPROVED">APPROVED</option><option value="REJECTED">REJECTED</option></select>
          </label>
          <label className="block text-xs font-medium">Legal clearance
            <select value={legalDecisions[row.id]??"REJECTED"} onChange={(event)=>setLegalDecisions((current)=>({...current,[row.id]:event.target.value as "APPROVED"|"REJECTED"}))} className="mt-1 w-full rounded-sm border border-line bg-transparent p-2 text-sm"><option value="APPROVED">APPROVED</option><option value="REJECTED">REJECTED</option></select>
          </label>
        </div>
        <label className="block text-xs font-medium">Private evidence object reference</label>
        <input value={sourceEvidence[row.id]??""} onChange={(event)=>setSourceEvidence((current)=>({...current,[row.id]:event.target.value}))} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Private object key / evidence reference"/>
        <label className="block text-xs font-medium">Evidence SHA-256</label>
        <input value={sourceHashes[row.id]??""} onChange={(event)=>setSourceHashes((current)=>({...current,[row.id]:event.target.value}))} className="w-full rounded-sm border border-line bg-transparent p-2 text-xs font-mono" placeholder="64-character lowercase SHA-256"/>
        <label className="block text-xs font-medium">Evidence byte size</label>
        <input inputMode="numeric" value={sourceSizes[row.id]??""} onChange={(event)=>setSourceSizes((current)=>({...current,[row.id]:event.target.value}))} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Verified byte size"/>
        <label className="block text-xs font-medium">Independent Legal review note</label>
        <textarea value={sourceNotes[row.id]??""} onChange={(event)=>setSourceNotes((current)=>({...current,[row.id]:event.target.value}))} rows={3} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Record rights and Legal basis"/>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!sourceEvidence[row.id]?.trim()||!(/^[a-f0-9]{64}$/.test(sourceHashes[row.id]??""))||!(Number(sourceSizes[row.id])>0)||!sourceNotes[row.id]?.trim()||sourceNotes[row.id].trim().length<8||sourceReview.isPending} onClick={()=>sourceReview.mutate({opportunityId:row.id,rightsStatus:rightsDecisions[row.id]??"REJECTED",legalStatus:legalDecisions[row.id]??"REJECTED",evidenceReference:sourceEvidence[row.id].trim(),note:sourceNotes[row.id].trim()})} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Record rights & Legal decision</button>
        </div>
      </article>)}
    </div>
  </section>;
}

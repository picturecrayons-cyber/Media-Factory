import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listLegalOpportunityAgreements, reviewOpportunityAgreementLegal } from "@/lib/bridge/opportunity-negotiation";

export function OpportunityLegalReviewDesk() {
  const qc=useQueryClient();
  const queryKey=["bridge-legal-opportunity-agreements"] as const;
  const queueQ=useQuery({queryKey,queryFn:()=>listLegalOpportunityAgreements(),retry:1});
  const [notes,setNotes]=useState<Record<string,string>>({});
  const review=useMutation({
    mutationFn:({agreementId,decision,note}:{agreementId:string;decision:"APPROVED"|"REJECTED";note:string})=>
      reviewOpportunityAgreementLegal({data:{agreementId,decision,note}}),
    onSuccess:(_result,variables)=>{toast("Independent Legal decision recorded");setNotes((current)=>({...current,[variables.agreementId]:""}));void qc.invalidateQueries({queryKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Legal review failed"),
  });
  if(queueQ.isPending)return <p className="text-sm text-muted">Loading Legal agreement queue…</p>;
  if(queueQ.isError)return <p role="alert" className="text-sm text-accent">Legal agreement queue unavailable. {queueQ.error.message}</p>;
  const rows=queueQ.data?.agreements??[];
  return <section className="space-y-4">
    <header><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Restricted Legal review</p><h2 className="mt-1 font-display text-2xl font-semibold">Commercial agreements</h2><p className="mt-2 text-sm text-muted">Only Legal Reviewer and Super Admin permissions can load this queue. Review is independent from the agreement creator and title owner.</p></header>
    {!rows.length?<p className="rounded-sm border border-dashed border-line p-4 text-sm text-muted">No commercial agreements are waiting for Legal review.</p>:rows.map((row)=><article key={row.id} className="space-y-3 rounded-sm border border-line p-4">
      <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">{row.title_name}</h3><p className="text-xs text-muted">Agreement v{row.version} · Owner {row.owner_user_id}</p></div><span className="rounded-sm border border-line px-2 py-1 text-xs">{row.agreement_status}</span></div>
      <div className="rounded-sm bg-surface p-3"><p className="text-xs font-semibold">Proposed agreement terms</p><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-xs text-muted">{JSON.stringify(row.terms,null,2)}</pre></div>
      {row.document_reference?<p className="text-xs text-muted">Private document reference: {row.document_reference}. Verify the stored document in the approved evidence workflow; do not expose a public URL.</p>:<p className="text-xs text-accent">BLOCKED — No agreement document reference supplied.</p>}
      <label className="block text-xs font-medium">Legal review note (minimum 8 characters)</label>
      <textarea value={notes[row.id]??""} onChange={(event)=>setNotes((current)=>({...current,[row.id]:event.target.value}))} rows={3} maxLength={4000} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Record the legal basis for approval or rejection"/>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!row.document_reference||!notes[row.id]?.trim()||notes[row.id].trim().length<8||review.isPending} onClick={()=>review.mutate({agreementId:row.id,decision:"APPROVED",note:notes[row.id].trim()})} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Approve Legal</button>
        <button type="button" disabled={!notes[row.id]?.trim()||notes[row.id].trim().length<8||review.isPending} onClick={()=>review.mutate({agreementId:row.id,decision:"REJECTED",note:notes[row.id].trim()})} className="rounded-sm border border-line px-3 py-2 text-sm">Reject</button>
      </div>
    </article>)}
  </section>;
}

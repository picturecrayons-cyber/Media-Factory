import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  assignOpportunitySignatories,
  listCommercialAgreementAdminQueue,
  submitOpportunityAgreementForLegal,
} from "@/lib/bridge/opportunity-negotiation";

export function OpportunityAgreementAdminDesk() {
  const qc=useQueryClient();
  const queryKey=["bridge-commercial-agreement-admin-queue"] as const;
  const queueQ=useQuery({queryKey,queryFn:()=>listCommercialAgreementAdminQueue(),retry:1});
  const submit=useMutation({
    mutationFn:(agreementId:string)=>submitOpportunityAgreementForLegal({data:{agreementId}}),
    onSuccess:()=>{toast("Agreement submitted to the independent Legal queue");void qc.invalidateQueries({queryKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Submission failed"),
  });
  const assign=useMutation({
    mutationFn:({agreementId,ownerSignatoryUserId}:{agreementId:string;ownerSignatoryUserId:string})=>
      assignOpportunitySignatories({data:{agreementId,ownerSignatoryUserId}}),
    onSuccess:()=>{toast("Owner and counterparty signatories assigned");void qc.invalidateQueries({queryKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Signatory assignment failed"),
  });
  if(queueQ.isPending)return <p className="text-sm text-muted">Loading agreement control queue…</p>;
  if(queueQ.isError)return <p role="alert" className="text-sm text-accent">Agreement control queue unavailable. {queueQ.error.message}</p>;
  const rows=queueQ.data?.agreements??[];
  return <section className="space-y-3">
    <header><h3 className="font-display text-xl font-semibold">Agreement control</h3><p className="text-xs text-muted">Super Admin submits drafts for independent Legal review and assigns verified signatories after Legal approval. Execution remains a separate evidence-verification gate.</p></header>
    {!rows.length?<p className="text-sm text-muted">No draft or Legal-approved agreements require Super Admin action.</p>:rows.map((row)=><article key={row.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
      <div><p className="font-medium">{row.title_name} · v{row.version}</p><p className="mt-1 text-xs text-muted">{row.agreement_status} · {row.participant_class} · {row.signatory_count} signatories / {row.signed_count} signed</p></div>
      {row.agreement_status==="DRAFT"?<button type="button" disabled={submit.isPending} onClick={()=>submit.mutate(row.id)} className="rounded-sm border border-accent px-3 py-2 text-xs text-accent">Submit for Legal</button>:row.agreement_status==="LEGAL_APPROVED"?<button type="button" disabled={assign.isPending} onClick={()=>assign.mutate({agreementId:row.id,ownerSignatoryUserId:row.owner_user_id})} className="rounded-sm border border-line px-3 py-2 text-xs">Assign signatories</button>:null}
    </article>)}
  </section>;
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listTitles } from "@/lib/bridge/titles";
import { createCommercialOpportunity, listMyCommercialOpportunities, listMyOpportunityEnquiries } from "@/lib/bridge/opportunity-network";
import { respondToOpportunityEnquiry } from "@/lib/bridge/opportunity-negotiation";

export function OpportunityOwnerWorkspace({ userId, organizationId }: { userId: string; organizationId?: string | null }) {
  const qc = useQueryClient();
  const [sourceTitleId, setSourceTitleId] = useState("");
  const [kind, setKind] = useState<"FINISHED_FILM" | "STORY_CONCEPT">("FINISHED_FILM");
  const [responses, setResponses] = useState<Record<string,string>>({});
  const opportunitiesKey = ["bridge-owner-opportunities",userId] as const;
  const enquiriesKey = ["bridge-opportunity-enquiries",userId] as const;
  const titlesQ = useQuery({ queryKey:["bridge-owner-source-titles",userId],queryFn:()=>listTitles(),retry:1 });
  const opportunitiesQ = useQuery({ queryKey:opportunitiesKey,queryFn:()=>listMyCommercialOpportunities(),retry:1 });
  const enquiriesQ = useQuery({ queryKey:enquiriesKey,queryFn:()=>listMyOpportunityEnquiries(),retry:1 });
  const create = useMutation({
    mutationFn:()=>createCommercialOpportunity({data:{sourceTitleId,kind}}),
    onSuccess:()=>{toast("Commercial opportunity draft created. Super Admin publication approval is still required.");setSourceTitleId("");void qc.invalidateQueries({queryKey:opportunitiesKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Opportunity draft could not be created"),
  });
  const respond = useMutation({
    mutationFn:({enquiryId,response}:{enquiryId:string;response:string})=>respondToOpportunityEnquiry({data:{enquiryId,status:"RESPONDED",response}}),
    onSuccess:()=>{toast("Enquiry response recorded");void qc.invalidateQueries({queryKey:enquiriesKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Enquiry response failed"),
  });
  if(titlesQ.isPending||opportunitiesQ.isPending||enquiriesQ.isPending) return <p role="status" className="text-sm text-muted">Loading your commercial workspace…</p>;
  if(titlesQ.isError||opportunitiesQ.isError||enquiriesQ.isError) return <p role="alert" className="rounded-sm border border-line p-4 text-sm">Commercial workspace data is unavailable. {titlesQ.error?.message??opportunitiesQ.error?.message??enquiriesQ.error?.message}</p>;
  const titles=titlesQ.data?.titles??[];
  const opportunities=opportunitiesQ.data?.opportunities??[];
  const enquiries=(enquiriesQ.data?.enquiries??[]).filter((item)=>item.owner_user_id===userId || Boolean(organizationId && item.owner_organization_id===organizationId));
  return <section className="space-y-5">
    <header><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Commercial network</p><h2 className="mt-1 font-display text-2xl font-semibold">Your opportunities and enquiries</h2><p className="mt-2 text-sm text-muted">Your Creator / Studio submission paths remain unchanged. Creating an opportunity draft does not publish it or grant rights.</p></header>
    <div className="rounded-sm border border-line p-4 space-y-3">
      <h3 className="font-semibold">Create an opportunity draft</h3>
      <div className="grid gap-3 sm:grid-cols-[1fr_190px_auto]">
        <select value={sourceTitleId} onChange={(event)=>setSourceTitleId(event.target.value)} className="min-w-0 rounded-sm border border-line bg-transparent px-3 py-2 text-sm">
          <option value="">Select one of your existing titles</option>
          {titles.map((title)=><option key={title.id} value={title.id}>{title.name} · {title.id.slice(0,8)}</option>)}
        </select>
        <select value={kind} onChange={(event)=>setKind(event.target.value as typeof kind)} className="rounded-sm border border-line bg-transparent px-3 py-2 text-sm">
          <option value="FINISHED_FILM">Finished Film</option><option value="STORY_CONCEPT">Story / Concept</option>
        </select>
        <button type="button" disabled={!sourceTitleId||create.isPending} onClick={()=>create.mutate()} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Create draft</button>
      </div>
      <p className="text-xs text-muted">Server checks canonical ownership and existing Finished Film or Story / Concept eligibility. Super Admin controls buyer/investor publication and participant grants.</p>
    </div>
    <div className="space-y-3">
      <h3 className="font-semibold">Your opportunity records</h3>
      {!opportunities.length?<p className="rounded-sm border border-dashed border-line p-4 text-sm text-muted">No commercial opportunity drafts yet.</p>:opportunities.map((op)=> <article key={op.id} className="rounded-sm border border-line p-3"><div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{op.source_title_id}</span><span className="text-xs text-muted">{op.publication_state}</span></div><p className="mt-1 text-xs text-muted">{op.opportunity_kind.replaceAll("_"," ")} · {op.buyer_visibility?"Buyer visible":"Buyer hidden"} · {op.investor_visibility?"Investor visible":"Investor hidden"}</p></article>)}
    </div>
    <div className="space-y-3">
      <h3 className="font-semibold">Incoming buyer / investor enquiries</h3>
      {!enquiries.length?<p className="rounded-sm border border-dashed border-line p-4 text-sm text-muted">No incoming enquiries for your opportunities.</p>:enquiries.map((enquiry)=><article key={enquiry.id} className="space-y-3 rounded-sm border border-line p-4">
        <div className="flex flex-wrap justify-between gap-2"><strong>{enquiry.title_name}</strong><span className="text-xs text-muted">{enquiry.participant_class} · {enquiry.status}</span></div>
        <p className="whitespace-pre-wrap text-sm text-muted">{enquiry.message}</p>
        {enquiry.owner_response?<p className="rounded-sm bg-surface p-3 text-sm">Your response: {enquiry.owner_response}</p>:null}
        {enquiry.status!=="CLOSED"&&enquiry.status!=="WITHDRAWN"?<div className="space-y-2"><textarea value={responses[enquiry.id]??""} onChange={(event)=>setResponses((current)=>({...current,[enquiry.id]:event.target.value}))} rows={3} maxLength={8000} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Write a response for this counterparty"/><button type="button" disabled={!responses[enquiry.id]?.trim()||respond.isPending} onClick={()=>respond.mutate({enquiryId:enquiry.id,response:responses[enquiry.id].trim()})} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Send response</button></div>:null}
      </article>)}
    </div>
  </section>;
}

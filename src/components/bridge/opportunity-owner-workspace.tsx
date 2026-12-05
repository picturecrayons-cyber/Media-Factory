import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listTitles } from "@/lib/bridge/titles";
import { createCommercialOpportunity, listMyCommercialOpportunities, listMyOpportunityEnquiries } from "@/lib/bridge/opportunity-network";
import {
  respondToOpportunityEnquiry,
  listOpportunityNegotiationThread,
  listMyOpportunityAgreements,
  respondToOpportunityOffer,
  submitOpportunityCounteroffer,
  createOpportunityAgreementDraft,
} from "@/lib/bridge/opportunity-negotiation";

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
        <OwnerNegotiationThread enquiryId={enquiry.id} />
        {enquiry.status!=="CLOSED"&&enquiry.status!=="WITHDRAWN"?<div className="space-y-2"><textarea value={responses[enquiry.id]??""} onChange={(event)=>setResponses((current)=>({...current,[enquiry.id]:event.target.value}))} rows={3} maxLength={8000} className="w-full rounded-sm border border-line bg-transparent p-2 text-sm" placeholder="Write a response for this counterparty"/><button type="button" disabled={!responses[enquiry.id]?.trim()||respond.isPending} onClick={()=>respond.mutate({enquiryId:enquiry.id,response:responses[enquiry.id].trim()})} className="rounded-sm border border-accent px-3 py-2 text-sm text-accent">Send response</button></div>:null}
      </article>)}
    </div>
  </section>;
}


function OwnerNegotiationThread({enquiryId}:{enquiryId:string}) {
  const qc=useQueryClient();
  const key=["bridge-opportunity-thread",enquiryId] as const;
  const [counterTerms,setCounterTerms]=useState('{"commercialProposal":"Rights-holder counteroffer","currency":"INR","amount":0,"territories":[],"languages":[],"rights":[],"termMonths":0,"exclusivity":"NON_EXCLUSIVE","conditions":[]}');
  const [documentReference,setDocumentReference]=useState("");
  const [agreementTerms,setAgreementTerms]=useState('{"parties":[],"rightsGranted":[],"territories":[],"languages":[],"termMonths":0,"revenueShare":{},"paymentTerms":{},"deliveryConditions":[],"terminationConditions":[]}');
  const [counterParent,setCounterParent]=useState<string|null>(null);
  const threadQ=useQuery({queryKey:key,queryFn:()=>listOpportunityNegotiationThread({data:{enquiryId}}),retry:1});
  const agreementsQ=useQuery({queryKey:["bridge-opportunity-agreements",enquiryId],queryFn:()=>listMyOpportunityAgreements({data:{enquiryId}}),retry:1});
  const respond=useMutation({
    mutationFn:({offerId,decision}:{offerId:string;decision:"ACCEPT_IN_PRINCIPLE"|"REJECT"})=>
      respondToOpportunityOffer({data:{offerId,decision,note:decision==="REJECT"?"Not accepted; please revise the proposal.":"Accepted in principle; subject to Legal agreement."}}),
    onSuccess:()=>{toast("Offer response recorded");void qc.invalidateQueries({queryKey:key});},
    onError:(error)=>toast(error instanceof Error?error.message:"Offer response failed"),
  });
  const counter=useMutation({
    mutationFn:({parentOfferId,terms}:{parentOfferId:string;terms:Record<string,unknown>})=>
      submitOpportunityCounteroffer({data:{enquiryId,parentOfferId,terms}}),
    onSuccess:()=>{toast("Rights-holder counteroffer recorded");setCounterParent(null);void qc.invalidateQueries({queryKey:key});},
    onError:(error)=>toast(error instanceof Error?error.message:"Counteroffer failed"),
  });
  const draft=useMutation({
    mutationFn:({offerId,terms}:{offerId:string;terms:Record<string,unknown>})=>
      createOpportunityAgreementDraft({data:{enquiryId,offerId,terms,documentReference:documentReference.trim()||undefined}}),
    onSuccess:()=>{toast("Agreement draft created. It is not executed or rights-granting.");void qc.invalidateQueries({queryKey:["bridge-opportunity-agreements",enquiryId]});},
    onError:(error)=>toast(error instanceof Error?error.message:"Agreement draft failed"),
  });
  if(threadQ.isPending)return <p className="text-xs text-muted">Loading offers…</p>;
  if(threadQ.isError)return <p role="alert" className="text-xs text-muted">Negotiation thread unavailable.</p>;
  const offers=threadQ.data?.offers??[];
  const pending=offers.filter((offer)=>offer.offer_status==="SUBMITTED"&&offer.proposer_role==="PARTICIPANT");
  const accepted=offers.filter((offer)=>offer.offer_status==="ACCEPTED_IN_PRINCIPLE");
  return <div className="space-y-3 border-t border-line pt-3">
    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted">Offers and agreements</h4>
    {offers.map((offer)=><div key={offer.id} className="space-y-2 rounded-sm border border-line p-3 text-xs">
      <div className="flex justify-between gap-2"><span>Offer v{offer.version}</span><span>{offer.offer_status}</span></div>
      <pre className="overflow-auto whitespace-pre-wrap text-[11px] text-muted">{JSON.stringify(offer.terms,null,2)}</pre>
      {offer.offer_status==="SUBMITTED"&&offer.proposer_role==="PARTICIPANT"?<div className="flex flex-wrap gap-2">
        <button type="button" disabled={respond.isPending} onClick={()=>respond.mutate({offerId:offer.id,decision:"ACCEPT_IN_PRINCIPLE"})} className="rounded-sm border border-accent px-2 py-1 text-accent">Accept in principle</button>
        <button type="button" disabled={respond.isPending} onClick={()=>respond.mutate({offerId:offer.id,decision:"REJECT"})} className="rounded-sm border border-line px-2 py-1">Reject</button>
        <button type="button" onClick={()=>setCounterParent(counterParent===offer.id?null:offer.id)} className="underline">Counteroffer</button>
      </div>:null}
      {counterParent===offer.id?<div className="space-y-2">
        <textarea value={counterTerms} onChange={(event)=>setCounterTerms(event.target.value)} rows={4} className="w-full rounded-sm border border-line bg-transparent p-2 font-mono text-xs"/>
        <button type="button" disabled={counter.isPending} onClick={()=>{try{const value:unknown=JSON.parse(counterTerms);if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Terms must be a JSON object");counter.mutate({parentOfferId:offer.id,terms:value as Record<string,unknown>});}catch(error){toast(error instanceof Error?error.message:"Invalid terms");}}} className="rounded-sm border border-accent px-2 py-1 text-accent">Send counteroffer</button>
      </div>:null}
    </div>)}
    {accepted.map((offer)=><div key={offer.id} className="space-y-2 rounded-sm border border-line p-3">
      <p className="text-xs font-medium">Offer v{offer.version} accepted in principle</p>
      <textarea value={agreementTerms} onChange={(event)=>setAgreementTerms(event.target.value)} rows={4} className="w-full rounded-sm border border-line bg-transparent p-2 font-mono text-xs"/>
      <input value={documentReference} onChange={(event)=>setDocumentReference(event.target.value)} className="w-full rounded-sm border border-line bg-transparent p-2 text-xs" placeholder="Private OCI agreement document object key"/>
      <button type="button" disabled={draft.isPending} onClick={()=>{try{const value:unknown=JSON.parse(agreementTerms);if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Agreement terms must be a JSON object");draft.mutate({offerId:offer.id,terms:value as Record<string,unknown>});}catch(error){toast(error instanceof Error?error.message:"Invalid agreement terms");}}} className="rounded-sm border border-accent px-2 py-1 text-xs text-accent">Create agreement draft</button>
    </div>)}
    {(agreementsQ.data?.agreements??[]).map((agreement)=><div key={agreement.id} className="rounded-sm border border-line p-3 text-xs">
      <div className="flex justify-between gap-2"><strong>Agreement v{agreement.version}</strong><span>{agreement.agreement_status}</span></div>
      <p className="mt-1 text-muted">Legal review and signatory verification are separate. No rights are granted by this draft.</p>
    </div>)}
  </div>;
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { inviteOpportunityParticipant } from "@/lib/bridge/opportunity-network";
import { OpportunityAgreementAdminDesk } from "@/components/bridge/opportunity-agreement-admin-desk";
import {
  listCommercialOpportunityQueue,
  publishCommercialOpportunity,
  revokeOpportunityParticipant,
  searchEligibleOpportunityParticipants,
} from "@/lib/bridge/opportunity-negotiation";

export function OpportunityAdminDesk() {
  const qc=useQueryClient();
  const [participantClass,setParticipantClass]=useState<"BUYER"|"INVESTOR">("BUYER");
  const [search,setSearch]=useState("");
  const [expiresAt,setExpiresAt]=useState("");
  const queueKey=["bridge-commercial-admin-queue"] as const;
  const queueQ=useQuery({queryKey:queueKey,queryFn:()=>listCommercialOpportunityQueue(),retry:1});
  const peopleQ=useQuery({queryKey:["bridge-commercial-eligible",participantClass,search],queryFn:()=>searchEligibleOpportunityParticipants({data:{participantClass,search}}),enabled:search.trim().length>=2,retry:1});
  const publish=useMutation({
    mutationFn:({opportunityId,buyerVisible,investorVisible}:{opportunityId:string;buyerVisible:boolean;investorVisible:boolean})=>
      publishCommercialOpportunity({data:{opportunityId,buyerVisible,investorVisible}}),
    onSuccess:()=>{toast("Opportunity visibility updated after canonical gate checks");void qc.invalidateQueries({queryKey:queueKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Publication failed"),
  });
  const invite=useMutation({
    mutationFn:({opportunityId,userId}:{opportunityId:string;userId:string})=>
      inviteOpportunityParticipant({data:{opportunityId,participantUserId:userId,participantClass,expiresAt:new Date(expiresAt).toISOString()}}),
    onSuccess:()=>{toast("Participant access granted and audited");void qc.invalidateQueries({queryKey:queueKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Participant invitation failed"),
  });
  const revoke=useMutation({
    mutationFn:(participantGrantId:string)=>revokeOpportunityParticipant({data:{participantGrantId,reason:"Access revoked by Super Admin"}}),
    onSuccess:()=>{toast("Participant access revoked");void qc.invalidateQueries({queryKey:queueKey});},
    onError:(error)=>toast(error instanceof Error?error.message:"Revocation failed"),
  });
  if(queueQ.isPending)return <p role="status" className="text-sm text-muted">Loading commercial opportunity control plane…</p>;
  if(queueQ.isError)return <p role="alert" className="rounded-sm border border-line p-4 text-sm">Commercial control plane unavailable. {queueQ.error.message}</p>;
  const opportunities=queueQ.data?.opportunities??[];
  const grants=queueQ.data?.participants??[];
  const people=peopleQ.data?.participants??[];
  return <section className="space-y-5">
    <header><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Super Admin control plane</p><h2 className="mt-1 font-display text-2xl font-semibold">Multi-Buyer & Multi-Investor Network</h2><p className="mt-2 text-sm text-muted">Publish only after the server rechecks canonical eligibility. Each Buyer and Investor receives a separate, revocable grant with a mandatory expiry.</p></header>
    {!opportunities.length?<p className="rounded-sm border border-dashed border-line p-4 text-sm text-muted">No Creator / Studio opportunity drafts have been submitted yet.</p>:opportunities.map((op)=><article key={op.id} className="space-y-3 rounded-sm border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{op.title_name}</h3><p className="text-xs text-muted">{op.opportunity_kind.replaceAll("_"," ")} · Owner {op.owner_user_id}</p></div><span className="rounded-sm border border-line px-2 py-1 text-xs">{op.publication_state}</span></div>
      <p className="text-xs text-muted">{op.active_participants} active participant grants · Buyer {op.buyer_visibility?"visible":"hidden"} · Investor {op.investor_visibility?"visible":"hidden"}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={publish.isPending} onClick={()=>publish.mutate({opportunityId:op.id,buyerVisible:true,investorVisible:false})} className="rounded-sm border border-line px-3 py-2 text-xs">Publish to Buyers</button>
        <button type="button" disabled={publish.isPending} onClick={()=>publish.mutate({opportunityId:op.id,buyerVisible:false,investorVisible:true})} className="rounded-sm border border-line px-3 py-2 text-xs">Publish to Investors</button>
        <button type="button" disabled={publish.isPending} onClick={()=>publish.mutate({opportunityId:op.id,buyerVisible:true,investorVisible:true})} className="rounded-sm border border-accent px-3 py-2 text-xs text-accent">Publish to Both</button>
        <button type="button" disabled={publish.isPending} onClick={()=>publish.mutate({opportunityId:op.id,buyerVisible:false,investorVisible:false})} className="rounded-sm border border-line px-3 py-2 text-xs">Pause discovery</button>
      </div>
      <div className="space-y-2 border-t border-line pt-3">
        <h4 className="text-sm font-medium">Grant participant access</h4>
        <div className="flex flex-wrap gap-2">
          <select value={participantClass} onChange={(event)=>setParticipantClass(event.target.value as "BUYER"|"INVESTOR")} className="rounded-sm border border-line bg-transparent px-2 py-2 text-xs"><option value="BUYER">Buyer</option><option value="INVESTOR">Investor</option></select>
          <input value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Search verified account email/name" className="min-w-0 flex-1 rounded-sm border border-line bg-transparent px-3 py-2 text-xs" />
          <input type="datetime-local" required value={expiresAt} onChange={(event)=>setExpiresAt(event.target.value)} aria-label="Participant access expiry" className="rounded-sm border border-line bg-transparent px-2 py-2 text-xs" />
        </div>
        {peopleQ.isFetching?<p className="text-xs text-muted">Searching verified accounts…</p>:null}
        {people.map((person)=><div key={person.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line p-2 text-xs">
          <span>{person.display_name||person.email} · {person.email}</span>
          <button type="button" disabled={invite.isPending||!expiresAt||new Date(expiresAt)<=new Date()||!((participantClass==="BUYER"&&op.buyer_visibility)||(participantClass==="INVESTOR"&&op.investor_visibility))} onClick={()=>invite.mutate({opportunityId:op.id,userId:person.user_id})} className="rounded-sm border border-accent px-2 py-1 text-accent">Grant access</button>
        </div>)}
        {search.trim().length>=2&&!people.length&&!peopleQ.isFetching?<p className="text-xs text-muted">No verified eligible accounts match.</p>:null}
      </div>
    </article>)}
    <div className="space-y-3">
      <h3 className="font-semibold">Participant grants</h3>
      {!grants.length?<p className="text-sm text-muted">No participant grants yet.</p>:grants.map((grant)=><div key={grant.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-xs">
        <span>{grant.display_name||grant.email} · {grant.participant_class} · {grant.grant_status}{grant.expires_at ? " · expires " + new Date(grant.expires_at).toLocaleDateString("en-IN") : ""}</span>
        {grant.grant_status==="ACTIVE"?<button type="button" disabled={revoke.isPending} onClick={()=>revoke.mutate(grant.id)} className="text-red-600 underline">Revoke</button>:null}
      </div>)}
    </div>
    <OpportunityAgreementAdminDesk />
    <p className="text-xs text-muted">Participant access does not grant title ownership, rights, screeners, playback, payment entitlement, delivery or publication. Legal approval and signed agreements remain separate.</p>
  </section>;
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listTitles } from "@/lib/bridge/titles";
import { decideDistributionInterestRequest, listDistributionInterestReviewQueue, listMyDistributionInterestRequests, respondToDistributionInterestRequest, submitDistributionInterestRequest } from "@/lib/bridge/distribution-interest";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";

const exploitationOptions = ["SVOD","TVOD","AVOD","FREE_AD_SUPPORTED","BROADCAST","THEATRICAL","INSTITUTIONAL","OTHER"] as const;

export function OwnerDistributionInterestDesk({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const titlesQ = useQuery({ queryKey: ["bridge-titles", userId], queryFn: () => listTitles(), retry: false });
  const requestsQ = useQuery({ queryKey: ["my-distribution-interest"], queryFn: () => listMyDistributionInterestRequests(), retry: false });
  const [titleId,setTitleId] = useState("");
  const [platform,setPlatform] = useState("");
  const [territories,setTerritories] = useState("");
  const [languages,setLanguages] = useState("");
  const [types,setTypes] = useState<string[]>(["SVOD"]);
  const [notes,setNotes] = useState("");
  const [responses,setResponses] = useState<Record<string,string>>({});
  const submit = useMutation({
    mutationFn: () => submitDistributionInterestRequest({data:{data:{
      titleId,targetPlatform:platform,
      territories:territories.split(",").map(v=>v.trim()).filter(Boolean),
      languages:languages.split(",").map(v=>v.trim()).filter(Boolean),
      exploitationTypes:types as (typeof exploitationOptions)[number][],ownerNotes:notes,
    }}}),
    onSuccess: async () => {
      toast.success("Distribution interest sent to Bridge for review");
      setPlatform("");setTerritories("");setLanguages("");setTypes(["SVOD"]);setNotes("");
      await qc.invalidateQueries({queryKey:["my-distribution-interest"]});
    },
    onError: e => toast.error(e instanceof Error ? e.message : "Request could not be submitted"),
  });
  const respond = useMutation({
    mutationFn:(input:{requestId:string;response:string})=>respondToDistributionInterestRequest({data:{data:input}}),
    onSuccess:async()=>{toast.success("Your information has been sent to Bridge");await qc.invalidateQueries({queryKey:["my-distribution-interest"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Response could not be sent"),
  });
  const titles=titlesQ.data?.titles ?? [];
  const eligible=titles.filter(t=>t.ownerAccountType==="independent_creator" || t.ownerAccountType==="studio");
  return <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
    <div><h2 className="font-display text-xl font-semibold">Distribution interest request</h2>
      <p className="mt-1 text-sm text-muted">Tell Bridge where you would like to explore distribution. This is a request for discussion only—not a rights grant, license, price offer, revenue split or publication approval.</p></div>
    {titlesQ.isError ? <div role="alert" className="text-sm text-muted">Your authorized titles could not be loaded. <button type="button" onClick={() => void titlesQ.refetch()} disabled={titlesQ.isFetching} className="font-semibold text-accent underline">{titlesQ.isFetching ? "Retrying…" : "Retry title list"}</button></div> : null}
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();submit.mutate();}}>
      <label className="text-sm sm:col-span-2">Your title
        <select required value={titleId} onChange={e=>setTitleId(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3">
          <option value="">Select an authorized title</option>{eligible.map(t=><option key={t.id} value={t.id}>{t.name} · {t.status}</option>)}
        </select>
      </label>
      <label className="text-sm sm:col-span-2">Target platform / distributor
        <input required minLength={2} maxLength={160} value={platform} onChange={e=>setPlatform(e.target.value)} placeholder="Name a platform, broadcaster or distributor" className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/>
      </label>
      <label className="text-sm">Territories (comma-separated)<input required value={territories} onChange={e=>setTerritories(e.target.value)} placeholder="e.g. India, Worldwide" className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <label className="text-sm">Languages (comma-separated)<input required value={languages} onChange={e=>setLanguages(e.target.value)} placeholder="e.g. Malayalam, English" className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <fieldset className="sm:col-span-2"><legend className="text-sm">Distribution formats being explored</legend>
        <div className="mt-2 flex flex-wrap gap-3">{exploitationOptions.map(v=><label key={v} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={types.includes(v)} onChange={e=>setTypes(current=>e.target.checked?[...current,v]:current.filter(x=>x!==v))}/>{v.replaceAll("_"," ")}</label>)}</div>
      </fieldset>
      <label className="text-sm sm:col-span-2">Additional information (optional)<textarea maxLength={2000} rows={3} value={notes} onChange={e=>setNotes(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-elevated p-3" placeholder="Share context or preferred contact details."/></label>
      <div className="sm:col-span-2 flex flex-wrap items-center gap-3"><button type="submit" disabled={submit.isPending || !titleId || !platform.trim() || !territories.trim() || !languages.trim() || !types.length} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{submit.isPending?"Submitting…":"Send distribution request"}</button><span className="text-xs text-muted">Bridge review is separate from Legal clearance and licensing approval.</span></div>
    </form>
    <div className="border-t border-line pt-4"><h3 className="font-semibold">Your requests</h3>
      {requestsQ.isPending?<p className="mt-2 text-sm text-muted">Loading requests…</p>:null}
      {requestsQ.isError?<p role="alert" className="mt-2 text-sm text-muted">Request history is unavailable.</p>:null}
      {requestsQ.data?.requests.length===0?<p className="mt-2 text-sm text-muted">No distribution requests submitted yet.</p>:null}
      <ul className="mt-2 divide-y divide-line">{(requestsQ.data?.requests??[]).map(r=><li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><span><strong>{r.title_name}</strong><span className="block text-xs text-muted">{r.target_platform} · {r.created_at?new Date(r.created_at).toLocaleDateString():""}</span>{r.owner_message?<span className="block text-xs text-muted">Bridge message: {r.owner_message}</span>:null}</span><span className="rounded-full border border-line px-3 py-1 text-xs">{r.status.replaceAll("_"," ")}</span>{r.status==="NEEDS_INFORMATION"?<div className="w-full"><p className="text-xs text-muted">{r.owner_message}</p><textarea rows={2} value={responses[r.id]??""} onChange={e=>setResponses(s=>({...s,[r.id]:e.target.value}))} className="mt-2 w-full rounded-lg border border-line bg-bg p-2 text-sm" placeholder="Reply to Bridge"/><button type="button" disabled={respond.isPending||!(responses[r.id]??"").trim()} onClick={()=>respond.mutate({requestId:r.id,response:responses[r.id]})} className="mt-2 rounded-full border border-line px-3 py-2 text-xs disabled:opacity-50">Send information</button></div>:null}</li>)}</ul>
    </div>
  </section>;
}

export function DistributionInterestReviewQueue() {
  const qc=useQueryClient();
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [messages,setMessages]=useState<Record<string,string>>({});
  const queue=useQuery({queryKey:["distribution-interest-review-queue"],queryFn:()=>listDistributionInterestReviewQueue(),retry:false,refetchInterval:30000});
  const decision=useMutation({
    mutationFn:(input:{requestId:string;decision:"START_REVIEW"|"REQUEST_INFORMATION"|"OPEN_DISCUSSION"|"DECLINE"|"CLOSE";ownerMessage?:string;reviewerNote?:string})=>decideDistributionInterestRequest({data:{data:input}}),
    onSuccess:async()=>{toast.success("Distribution request decision recorded");await qc.invalidateQueries({queryKey:["distribution-interest-review-queue"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Review decision failed"),
  });
  const requests=queue.data?.requests??[];
  return <section className="space-y-4"><div><h2 className="font-display text-2xl font-semibold">Distribution Interest · Bridge Review Queue</h2><p className="mt-1 text-sm text-muted">Internal opportunity triage only. These actions never create or amend rights grants, commercial terms, payment records, QC or Loop publication.</p></div>
    {queue.isPending?<p className="text-sm text-muted">Loading distribution requests…</p>:null}
    {queue.isError?<p role="alert" className="text-sm text-muted">Review queue unavailable. This account may not have reviewer access.</p>:null}
    {requests.length===0 && queue.isSuccess?<p className="rounded-xl border border-line p-5 text-sm text-muted">No active distribution interest requests.</p>:null}
    <div className="space-y-3">{requests.map(r=><article key={r.id} className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{r.title_name}</h3><p className="text-xs text-muted">{r.owner_name||r.owner_email||"Owner"}{r.organization_name?" · "+r.organization_name:""} · {r.target_platform}</p></div><span className="rounded-full border border-line px-3 py-1 text-xs">{r.status.replaceAll("_"," ")}</span></div>
      <p className="mt-3 text-sm"><strong>Territories:</strong> {r.territories.join(", ")} · <strong>Languages:</strong> {r.languages.join(", ")}</p><p className="mt-1 text-sm"><strong>Formats:</strong> {r.exploitation_types.join(", ")}</p>
      {r.owner_notes?<p className="mt-2 whitespace-pre-wrap text-sm text-muted">{r.owner_notes}</p>:null}{r.owner_response?<p className="mt-2 whitespace-pre-wrap text-sm text-muted"><strong>Owner response:</strong> {r.owner_response}</p>:null}
      <Link to="/title/$id" params={{id:r.title_id}} className="mt-2 inline-block text-xs font-semibold text-accent underline">Open title workspace</Link>
      <label className="mt-3 block text-xs">Message to owner (required for information request)<textarea rows={2} maxLength={1200} value={messages[r.id]??""} onChange={e=>setMessages(s=>({...s,[r.id]:e.target.value}))} className="mt-1 w-full rounded-lg border border-line bg-bg p-2"/></label>
      <label className="mt-2 block text-xs">Internal reviewer note (not shown to owner)<textarea rows={2} maxLength={2000} value={notes[r.id]??""} onChange={e=>setNotes(s=>({...s,[r.id]:e.target.value}))} className="mt-1 w-full rounded-lg border border-line bg-bg p-2"/></label>
      <div className="mt-3 flex flex-wrap gap-2">
        {r.status==="SUBMITTED"?<button disabled={decision.isPending} onClick={()=>decision.mutate({requestId:r.id,decision:"START_REVIEW",reviewerNote:notes[r.id]})} className="rounded-full bg-fg px-3 py-2 text-xs font-semibold text-bg disabled:opacity-50">Start review</button>:null}
        {r.status==="NEEDS_INFORMATION"?<span className="text-xs text-muted">Waiting for owner information</span>:null}{r.status==="UNDER_REVIEW"?<>
          <button disabled={decision.isPending||!(messages[r.id]??"").trim()} onClick={()=>decision.mutate({requestId:r.id,decision:"REQUEST_INFORMATION",ownerMessage:messages[r.id],reviewerNote:notes[r.id]})} className="rounded-full border border-line px-3 py-2 text-xs disabled:opacity-50">Request information</button>
          <button disabled={decision.isPending} onClick={()=>decision.mutate({requestId:r.id,decision:"OPEN_DISCUSSION",reviewerNote:notes[r.id]})} className="rounded-full border border-line px-3 py-2 text-xs disabled:opacity-50">Open discussion</button>
          <button disabled={decision.isPending} onClick={()=>decision.mutate({requestId:r.id,decision:"DECLINE",reviewerNote:notes[r.id]})} className="rounded-full border border-line px-3 py-2 text-xs disabled:opacity-50">Decline</button>
        </>:null}
        {r.status==="DISCUSSION"?<button disabled={decision.isPending} onClick={()=>decision.mutate({requestId:r.id,decision:"CLOSE",reviewerNote:notes[r.id]})} className="rounded-full border border-line px-3 py-2 text-xs disabled:opacity-50">Close request</button>:null}
      </div>
    </article>)}</div>
  </section>;
}

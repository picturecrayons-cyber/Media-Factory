import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { listRegisteredBuyers,listBuyerContentMatches,createBuyerContentMapping,updateBuyerContentMapping } from "@/lib/bridge/buyer-network-completion";

type Buyer={user_id:string;email:string;display_name:string;organization_name:string|null;email_verified:boolean};
type Mapping={id:string;buyer_user_id:string;content_category:string;title_id:string|null;concept_submission_id:string|null;mapping_state:string;reason:string;title_name:string|null;title_status:string|null;language:string|null;curation_status:string|null};

export function BuyerNetworkConsole(){
 const qc=useQueryClient();
 const [tab,setTab]=useState<"buyers"|"mappings">("buyers");
 const [buyer,setBuyer]=useState("");
 const [category,setCategory]=useState<"FINISHED_FILM"|"STORY_CONCEPT">("FINISHED_FILM");
 const [titleId,setTitleId]=useState("");
 const [conceptId,setConceptId]=useState("");
 const [reason,setReason]=useState("");
 const [state,setState]=useState("RESEARCH_MATCH");
 const buyersQ=useQuery({queryKey:["bridge-registered-buyers"],queryFn:()=>listRegisteredBuyers()});
 const mappingsQ=useQuery({queryKey:["bridge-buyer-content-mappings"],queryFn:()=>listBuyerContentMatches({data:{limit:100}})});
 const refresh=async()=>{await qc.invalidateQueries({queryKey:["bridge-registered-buyers"]});await qc.invalidateQueries({queryKey:["bridge-buyer-content-mappings"]});};
 const create=useMutation({mutationFn:createBuyerContentMapping,onSuccess:refresh});
 const update=useMutation({mutationFn:updateBuyerContentMapping,onSuccess:refresh});
 const buyers=(buyersQ.data?.buyers??[]) as Buyer[];
 const mappings=(mappingsQ.data?.mappings??[]) as Mapping[];
 const selected=useMemo(()=>buyers.find(b=>b.user_id===buyer)??null,[buyers,buyer]);
 return <section className="space-y-4">
  <header className="rounded-2xl border border-line bg-surface p-5">
   <p className="text-xs uppercase tracking-wider text-accent">Private distribution operations</p>
   <h3 className="mt-1 font-display text-2xl font-semibold">Buyer Network</h3>
   <p className="text-sm text-muted">Registered buyers, prospect research and controlled content introductions.</p>
   <div className="mt-4 flex gap-2"><Button size="sm" variant={tab==="buyers"?"default":"outline"} onClick={()=>setTab("buyers")}>Registered Buyers</Button><Button size="sm" variant={tab==="mappings"?"default":"outline"} onClick={()=>setTab("mappings")}>Content Mapping</Button></div>
  </header>
  {tab==="buyers"? <section className="space-y-3">
   <h4 className="font-semibold">Registered Buyer Accounts</h4>
   {buyersQ.isLoading?<p className="text-sm text-muted">Loading Buyers…</p>:buyersQ.isError?<p className="text-sm">Buyer registry unavailable: {String(buyersQ.error)}</p>:buyers.length?buyers.map(b=><article key={b.user_id} className="rounded-xl border border-line p-4"><div className="font-medium">{b.display_name||b.email}</div><div className="text-xs text-muted">{b.organization_name||"No organization"} · {b.email}</div><div className="mt-2 text-xs">{b.email_verified?"Email verified":"Email unverified"} · Registered Buyer account</div></article>):<p className="rounded-xl border border-dashed p-5 text-sm text-muted">No registered Buyer accounts found.</p>}
  </section>:<section className="grid gap-4 xl:grid-cols-2">
   <div className="rounded-xl border border-line p-4 space-y-3">
    <h4 className="font-semibold">Create internal research match</h4>
    <label className="block text-xs text-muted">Registered Buyer<select value={buyer} onChange={e=>setBuyer(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-bg p-2 text-sm"><option value="">Select Buyer</option>{buyers.map(b=><option key={b.user_id} value={b.user_id}>{b.display_name||b.email}</option>)}</select></label>
    <label className="block text-xs text-muted">Content category<select value={category} onChange={e=>setCategory(e.target.value as typeof category)} className="mt-1 w-full rounded-lg border border-line bg-bg p-2 text-sm"><option value="FINISHED_FILM">Finished Film</option><option value="STORY_CONCEPT">Story / Concept</option></select></label>
    {category==="FINISHED_FILM"?<label className="block text-xs text-muted">Canonical Bridge Title ID<input value={titleId} onChange={e=>setTitleId(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-bg p-2 text-sm"/></label>:<label className="block text-xs text-muted">Canonical Concept Submission ID<input value={conceptId} onChange={e=>setConceptId(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-bg p-2 text-sm"/></label>}
    <label className="block text-xs text-muted">Research reason<textarea value={reason} onChange={e=>setReason(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-line bg-bg p-2 text-sm"/></label>
    <Button disabled={create.isPending||!buyer||reason.trim().length<8||(category==="FINISHED_FILM"?!titleId:!conceptId)} onClick={()=>create.mutate({data:{buyerUserId:buyer,contentCategory:category,...(category==="FINISHED_FILM"?{titleId}:{conceptSubmissionId:conceptId}),reason}})}>Create research match</Button>
    {create.isError?<p className="text-xs text-red-500">{String(create.error)}</p>:null}
   </div>
   <div className="space-y-3">
    <h4 className="font-semibold">Mapping pipeline</h4>
    {mappingsQ.isLoading?<p className="text-sm text-muted">Loading mappings…</p>:mappingsQ.isError?<p className="text-sm">Mapping list unavailable.</p>:mappings.map(m=><article key={m.id} className="rounded-xl border border-line p-3">
     <div className="font-medium">{m.title_name||m.concept_submission_id||m.title_id}</div><div className="text-xs text-muted">{m.content_category} · {m.mapping_state} · {m.title_status||m.curation_status||"Concept"}</div>
     <p className="mt-1 text-xs">{m.reason}</p>
     <div className="mt-2 flex gap-2"><select value={m.mapping_state} onChange={e=>setState(e.target.value)} className="rounded-lg border border-line bg-bg p-2 text-xs">{["RESEARCH_MATCH","INTRODUCTION_PROPOSED","INTRODUCTION_APPROVED","DECLINED"].map(s=><option key={s}>{s}</option>)}</select><Button size="sm" variant="outline" onClick={()=>update.mutate({data:{id:m.id,state,reason:m.reason}})}>Update state</Button></div>
    </article>)}
   </div>
  </section>}
 </section>;
}

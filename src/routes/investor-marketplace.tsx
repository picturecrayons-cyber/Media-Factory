import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listApprovedInvestorProjects, submitInvestorProjectInterest } from "@/lib/bridge/marketplace";

export const Route=createFileRoute("/investor-marketplace")({component:InvestorMarketplace});
function InvestorMarketplace(){return <RequireBridge allow="investor">{actor=><BridgeShell actor={actor} title="Investor Desk"><InvestorBody userId={actor.userId}/></BridgeShell>}</RequireBridge>;}
function InvestorBody({userId}:{userId:string}){
 const qc=useQueryClient();const projects=useQuery({queryKey:["investor-approved-projects",userId],queryFn:()=>listApprovedInvestorProjects(),retry:1});
 const [draft,setDraft]=useState<{id:string;title:string}|null>(null);const [message,setMessage]=useState("");
 const submit=useMutation({mutationFn:()=>submitInvestorProjectInterest({data:{filmListingId:draft!.id,message}}),onSuccess:()=>{toast.success("Non-binding interest submitted");setDraft(null);setMessage("");void qc.invalidateQueries({queryKey:["investor-approved-projects",userId]});},onError:e=>toast.error(e.message)});
 const rows=projects.data??[];
 return <div className="space-y-5"><header className="rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">Approved film projects</h2><p className="mt-1 text-sm text-muted">Review approved Marketplace projects and submit a non-binding expression of interest. No investment offer, commitment, amount, return, shareholding, or payment is created.</p></header>{projects.isPending?<p className="text-sm text-muted">Loading projects…</p>:projects.isError?<p role="alert" className="text-sm text-accent">Investor project list unavailable.</p>:rows.length===0?<p className="text-sm text-muted">No approved film projects are currently available.</p>:<div className="grid gap-3 md:grid-cols-2">{rows.map((p:any)=><article key={p.listing_id} className="rounded-xl border border-line bg-surface p-4"><h3 className="font-semibold">{p.headline}</h3><p className="text-xs text-muted">{p.title_name} · {p.language} · {p.year??"Year not supplied"} · {p.creator_name}</p><p className="mt-2 text-sm">{p.description}</p><button className="mt-3 rounded-lg bg-accent px-3 py-2 text-sm text-bg" onClick={()=>setDraft({id:p.listing_id,title:p.headline})}>Express non-binding interest</button></article>)}</div>}
 {draft?<section className="rounded-xl border border-line bg-surface p-4"><div className="flex justify-between gap-2"><h2 className="font-semibold">{draft.title}</h2><button className="text-sm text-muted" onClick={()=>setDraft(null)}>Close</button></div><label className="mt-3 block text-sm">Message<textarea className="mt-1 w-full rounded-lg border border-line bg-bg p-2" rows={5} maxLength={3000} value={message} onChange={e=>setMessage(e.target.value)} placeholder="Share your non-binding interest and request a conversation."/></label><button className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm text-bg" disabled={submit.isPending||message.trim().length<10} onClick={()=>submit.mutate()}>Submit expression of interest</button></section>:null}
 <p className="text-xs text-muted">Expressions of interest are not investment offers or commitments. Any investment discussion, terms, agreements, investor mapping, ownership participation and payment require separate legal and approval workflows.</p></div>;
}

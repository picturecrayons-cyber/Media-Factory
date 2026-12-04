import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listTitles } from "@/lib/bridge/titles";
import { createStudioMilestone, listStudioMilestones, updateStudioMilestone } from "@/lib/bridge/studio-schedule";
import { toast } from "sonner";

export function StudioOperationsWorkspace() {
  const qc=useQueryClient();
  const titlesQ=useQuery({queryKey:["bridge-titles","studio-operations"],queryFn:()=>listTitles(),retry:false});
  const scheduleQ=useQuery({queryKey:["studio-milestones"],queryFn:()=>listStudioMilestones(),retry:false});
  const [titleId,setTitleId]=useState("");
  const [label,setLabel]=useState("");
  const [details,setDetails]=useState("");
  const [dueAt,setDueAt]=useState("");
  const create=useMutation({
    mutationFn:()=>createStudioMilestone({data:{titleId,label,details,dueAt:new Date(dueAt).toISOString()}}),
    onSuccess:async()=>{toast.success("Studio milestone scheduled");setLabel("");setDetails("");setDueAt("");await qc.invalidateQueries({queryKey:["studio-milestones"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Milestone could not be scheduled"),
  });
  const update=useMutation({
    mutationFn:(input:{milestoneId:string;status:"IN_PROGRESS"|"COMPLETED"|"CANCELLED"})=>updateStudioMilestone({data:input}),
    onSuccess:async()=>{toast.success("Milestone updated");await qc.invalidateQueries({queryKey:["studio-milestones"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Milestone update failed"),
  });
  const titles=titlesQ.data?.titles??[];
  const studioTitles=titles.filter(t=>t.ownerAccountType==="studio");
  const milestones=scheduleQ.data?.milestones??[];
  const activeTitles=titles.filter(t=>!["DRAFT","DELIVERED"].includes(t.status)).length;
  const inQc=titles.filter(t=>t.status==="QC_REVIEW").length;
  const rightsReview=titles.filter(t=>t.status==="RIGHTS_REVIEW").length;
  const licensingReady=titles.filter(t=>t.status==="LICENSING_READY").length;
  const live=titles.filter(t=>["LIVE_FOR_BUYERS","LICENSED"].includes(t.status)).length;
  return <div className="space-y-5">
    <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
      <div><h3 className="font-display text-xl font-semibold">Studio schedule</h3><p className="mt-1 text-sm text-muted">Create and track real title milestones for your verified Studio organization. Only active Studio owners, admins and producers can schedule or update milestones.</p></div>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
        <label className="text-sm sm:col-span-2">Studio title<select required value={titleId} onChange={e=>setTitleId(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"><option value="">Select title</option>{studioTitles.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="text-sm sm:col-span-2">Milestone<input required minLength={2} maxLength={120} value={label} onChange={e=>setLabel(e.target.value)} placeholder="e.g. Picture lock review" className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <label className="text-sm">Due date & time<input required type="datetime-local" value={dueAt} onChange={e=>setDueAt(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <label className="text-sm">Details (optional)<input maxLength={2000} value={details} onChange={e=>setDetails(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <div className="sm:col-span-2"><button type="submit" disabled={create.isPending||!titleId||!label.trim()||!dueAt} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{create.isPending?"Saving…":"Add milestone"}</button></div>
      </form>
      {scheduleQ.isPending?<p className="text-sm text-muted">Loading scheduled milestones…</p>:null}
      {scheduleQ.isError?<p role="alert" className="text-sm text-muted">Schedule data unavailable. Confirm your Studio membership or retry.</p>:null}
      {scheduleQ.isSuccess&&milestones.length===0?<p className="text-sm text-muted">No milestones scheduled yet.</p>:null}
      <ul className="divide-y divide-line">{milestones.map(m=><li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
        <div><p className="font-medium">{m.label}</p><p className="text-xs text-muted">{m.title_name} · {new Date(m.due_at).toLocaleString()}</p>{m.details?<p className="mt-1 text-sm text-muted">{m.details}</p>:null}<p className="mt-1 text-xs">{m.status.replaceAll("_"," ")}</p></div>
        <div className="flex flex-wrap gap-2">{m.status==="PLANNED"?<button onClick={()=>update.mutate({milestoneId:m.id,status:"IN_PROGRESS"})} disabled={update.isPending} className="rounded-full border border-line px-3 py-2 text-xs">Start</button>:null}{m.status==="IN_PROGRESS"?<button onClick={()=>update.mutate({milestoneId:m.id,status:"COMPLETED"})} disabled={update.isPending} className="rounded-full border border-line px-3 py-2 text-xs">Complete</button>:null}{["PLANNED","IN_PROGRESS"].includes(m.status)?<button onClick={()=>update.mutate({milestoneId:m.id,status:"CANCELLED"})} disabled={update.isPending} className="rounded-full border border-line px-3 py-2 text-xs">Cancel</button>:null}</div>
      </li>)}</ul>
    </section>
    <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
      <div><h3 className="font-display text-xl font-semibold">Studio portfolio insights</h3><p className="mt-1 text-sm text-muted">Counts are calculated from titles returned by the authenticated Studio workspace. No estimated revenue or synthetic activity is included.</p></div>
      {titlesQ.isPending?<p className="text-sm text-muted">Loading portfolio metrics…</p>:null}
      {titlesQ.isError?<p role="alert" className="text-sm text-muted">Portfolio metrics are unavailable.</p>:null}
      {titlesQ.isSuccess?<div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[["Titles",titles.length],["Active",activeTitles],["QC review",inQc],["Rights review",rightsReview],["Licensing ready",licensingReady],["Live / licensed",live]].map(([name,value])=><div key={name} className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{name}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>)}
      </div>:null}
    </section>
  </div>;
}

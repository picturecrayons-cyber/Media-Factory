import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listTitles } from "@/lib/bridge/titles";
import { createStudioMilestone, listStudioMilestones, updateStudioMilestone } from "@/lib/bridge/studio-schedule";
import { toast } from "sonner";

const eventTypes=["PRE_PRODUCTION","SHOOT_DAY","WRAP","DIT_HANDOFF","POST_PRODUCTION","DELIVERY","OTHER"] as const;

export function StudioOperationsWorkspace() {
  const qc=useQueryClient();
  const titlesQ=useQuery({queryKey:["bridge-titles","studio-operations"],queryFn:()=>listTitles(),retry:false});
  const scheduleQ=useQuery({queryKey:["studio-milestones"],queryFn:()=>listStudioMilestones(),retry:false});
  const [titleId,setTitleId]=useState("");
  const [eventType,setEventType]=useState<(typeof eventTypes)[number]>("PRE_PRODUCTION");
  const [eventName,setEventName]=useState("");
  const [startsAt,setStartsAt]=useState("");
  const [endsAt,setEndsAt]=useState("");
  const [location,setLocation]=useState("");
  const [notes,setNotes]=useState("");
  const create=useMutation({
    mutationFn:()=>createStudioMilestone({data:{titleId,eventType,eventName,startsAt:new Date(startsAt).toISOString(),endsAt:new Date(endsAt).toISOString(),location,notes}}),
    onSuccess:async()=>{toast.success("Production event scheduled");setEventName("");setStartsAt("");setEndsAt("");setLocation("");setNotes("");await qc.invalidateQueries({queryKey:["studio-milestones"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Schedule event could not be created"),
  });
  const update=useMutation({
    mutationFn:(input:{eventId:string;status:"IN_PROGRESS"|"COMPLETED"|"CANCELLED"})=>updateStudioMilestone({data:input}),
    onSuccess:async()=>{toast.success("Schedule event updated");await qc.invalidateQueries({queryKey:["studio-milestones"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Schedule event update failed"),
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
      <div><h3 className="font-display text-xl font-semibold">Studio schedule</h3><p className="mt-1 text-sm text-muted">Create and track real production and delivery events using the existing Bridge production schedule. Only active Studio owners, admins and producers can schedule or update events.</p></div>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
        <label className="text-sm sm:col-span-2">Studio title<select required value={titleId} onChange={e=>setTitleId(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"><option value="">Select title</option>{studioTitles.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="text-sm">Event type<select value={eventType} onChange={e=>setEventType(e.target.value as (typeof eventTypes)[number])} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3">{eventTypes.map(v=><option key={v} value={v}>{v.replaceAll("_"," ")}</option>)}</select></label>
        <label className="text-sm">Event name<input required minLength={1} maxLength={180} value={eventName} onChange={e=>setEventName(e.target.value)} placeholder="e.g. Picture lock review" className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <label className="text-sm">Starts<input required type="datetime-local" value={startsAt} onChange={e=>setStartsAt(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <label className="text-sm">Ends<input required type="datetime-local" value={endsAt} onChange={e=>setEndsAt(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <label className="text-sm">Location (optional)<input maxLength={240} value={location} onChange={e=>setLocation(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <label className="text-sm">Notes (optional)<input maxLength={4000} value={notes} onChange={e=>setNotes(e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
        <div className="sm:col-span-2"><button type="submit" disabled={create.isPending||!titleId||!eventName.trim()||!startsAt||!endsAt} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{create.isPending?"Saving…":"Add schedule event"}</button></div>
      </form>
      {scheduleQ.isPending?<p className="text-sm text-muted">Loading scheduled events…</p>:null}
      {scheduleQ.isError?<p role="alert" className="text-sm text-muted">Schedule data unavailable. Confirm your Studio membership or retry.</p>:null}
      {scheduleQ.isSuccess&&milestones.length===0?<p className="text-sm text-muted">No production or delivery events scheduled yet.</p>:null}
      <ul className="divide-y divide-line">{milestones.map(m=><li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
        <div><p className="font-medium">{m.event_name}</p><p className="text-xs text-muted">{m.title_name} · {m.event_type.replaceAll("_"," ")}</p><p className="text-xs text-muted">{new Date(m.starts_at).toLocaleString()} – {new Date(m.ends_at).toLocaleString()}</p>{m.location?<p className="text-xs text-muted">{m.location}</p>:null}{m.notes?<p className="mt-1 text-sm text-muted">{m.notes}</p>:null}<p className="mt-1 text-xs">{m.status.replaceAll("_"," ")}</p></div>
        <div className="flex flex-wrap gap-2">{m.status==="SCHEDULED"?<button onClick={()=>update.mutate({eventId:m.id,status:"IN_PROGRESS"})} disabled={update.isPending} className="rounded-full border border-line px-3 py-2 text-xs">Start</button>:null}{["SCHEDULED","IN_PROGRESS"].includes(m.status)?<button onClick={()=>update.mutate({eventId:m.id,status:"COMPLETED"})} disabled={update.isPending} className="rounded-full border border-line px-3 py-2 text-xs">Complete</button>:null}{["SCHEDULED","IN_PROGRESS"].includes(m.status)?<button onClick={()=>update.mutate({eventId:m.id,status:"CANCELLED"})} disabled={update.isPending} className="rounded-full border border-line px-3 py-2 text-xs">Cancel</button>:null}</div>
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

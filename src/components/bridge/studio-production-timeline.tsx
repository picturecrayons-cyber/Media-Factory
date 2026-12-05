import { useQuery } from "@tanstack/react-query";
import { listStudioProductionTimeline } from "@/lib/bridge/studio-operations";
import { Link } from "@tanstack/react-router";

export function StudioProductionTimeline() {
  const query=useQuery({queryKey:["studio-production-timeline"],queryFn:()=>listStudioProductionTimeline(),retry:false});
  const events=query.data?.events??[];
  return <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
    <div><h3 className="font-display text-xl font-semibold">Production tracking & activity</h3><p className="mt-1 text-sm text-muted">Title lifecycle events from your verified Studio organization. Reviewer notes and internal decisions are not exposed here.</p></div>
    {query.isPending?<p className="text-sm text-muted">Loading Studio production activity…</p>:null}
    {query.isError?<p role="alert" className="text-sm text-muted">Studio production activity is unavailable. Check organization membership and retry.</p>:null}
    {query.isSuccess&&events.length===0?<p className="text-sm text-muted">No title lifecycle activity has been recorded for this Studio organization yet.</p>:null}
    <ul className="divide-y divide-line">{events.map((event,index)=><li key={event.titleId+"-"+event.createdAt+"-"+index} className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div><Link to="/title/$id" params={{id:event.titleId}} className="font-medium hover:text-accent">{event.titleName}</Link><p className="mt-1 text-xs text-muted">{event.fromStatus?event.fromStatus.replaceAll("_"," ")+" → ":""}{event.toStatus.replaceAll("_"," ")}</p></div>
      <time className="text-xs text-muted" dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
    </li>)}</ul>
    <p className="text-xs text-muted">This is an activity timeline, not a future production schedule. No planned dates are fabricated.</p>
  </section>;
}

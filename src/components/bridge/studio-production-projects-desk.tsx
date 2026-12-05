import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { createStudioProductionProject, listStudioProductionProjects, listStudioProjectEligibleTitles, updateStudioProductionProject } from "@/lib/bridge/studio-projects";
import { toast } from "sonner";

const types=["FEATURE","SHORT","SERIES","DOCUMENTARY","OTHER"] as const;
const statuses=["PRE_PRODUCTION","IN_PRODUCTION","WRAP","POST_PRODUCTION","COMPLETED","ON_HOLD"] as const;

export function StudioProductionProjectsDesk(){
  const qc=useQueryClient();
  const titlesQ=useQuery({queryKey:["bridge-titles","studio-projects"],queryFn:()=>listStudioProjectEligibleTitles(),retry:false});
  const projectsQ=useQuery({queryKey:["studio-production-projects"],queryFn:()=>listStudioProductionProjects(),retry:false});
  const [draft,setDraft]=useState({titleId:"",name:"",projectCode:"",productionType:"" as string,status:"PRE_PRODUCTION" as string,plannedStartDate:"",plannedEndDate:"",primaryLocation:""});
  const create=useMutation({
    mutationFn:()=>createStudioProductionProject({data:{...draft,productionType:draft.productionType as (typeof types)[number],status:draft.status as (typeof statuses)[number],plannedStartDate:draft.plannedStartDate||undefined,plannedEndDate:draft.plannedEndDate||undefined}}),
    onSuccess:async()=>{toast.success("Studio production project created");setDraft({titleId:"",name:"",projectCode:"",productionType:"",status:"PRE_PRODUCTION",plannedStartDate:"",plannedEndDate:"",primaryLocation:""});await qc.invalidateQueries({queryKey:["studio-production-projects"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Production project could not be created"),
  });
  const update=useMutation({
    mutationFn:(input:{projectId:string;status:(typeof statuses)[number]})=>updateStudioProductionProject({data:input}),
    onSuccess:async()=>{toast.success("Production status updated");await qc.invalidateQueries({queryKey:["studio-production-projects"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"Production status update failed"),
  });
  const titles=titlesQ.data?.titles??[];
  const projects=projectsQ.data?.projects??[];
  return <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
    <div><h3 className="font-display text-xl font-semibold">Studio production projects</h3><p className="mt-1 text-sm text-muted">Create a project against an authorized Production-classified Studio title. Test, legacy and unclassified records are excluded. Projects and title links use existing Bridge production tables.</p></div>
    {titlesQ.isSuccess&&titles.length===0?<p className="rounded-lg border border-line p-3 text-sm text-muted">No Production-classified Studio titles are available yet. Test, legacy and unclassified records are intentionally excluded.</p>:null}
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();create.mutate();}}>
      <label className="text-sm sm:col-span-2">Linked Studio title<select required value={draft.titleId} onChange={e=>setDraft(s=>({...s,titleId:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"><option value="">Select title</option>{titles.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className="text-sm sm:col-span-2">Project name<input required minLength={2} maxLength={160} value={draft.name} onChange={e=>setDraft(s=>({...s,name:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <label className="text-sm">Production type<select required value={draft.productionType} onChange={e=>setDraft(s=>({...s,productionType:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"><option value="">Select type</option>{types.map(v=><option key={v}>{v}</option>)}</select></label>
      <label className="text-sm">Initial status<select value={draft.status} onChange={e=>setDraft(s=>({...s,status:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3">{statuses.map(v=><option key={v}>{v}</option>)}</select></label>
      <label className="text-sm">Project code (optional)<input maxLength={80} value={draft.projectCode} onChange={e=>setDraft(s=>({...s,projectCode:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <label className="text-sm">Primary location (optional)<input maxLength={240} value={draft.primaryLocation} onChange={e=>setDraft(s=>({...s,primaryLocation:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <label className="text-sm">Planned start (optional)<input type="date" value={draft.plannedStartDate} onChange={e=>setDraft(s=>({...s,plannedStartDate:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <label className="text-sm">Planned end (optional)<input type="date" value={draft.plannedEndDate} onChange={e=>setDraft(s=>({...s,plannedEndDate:e.target.value}))} className="mt-1 h-11 w-full rounded-lg border border-line bg-elevated px-3"/></label>
      <div className="sm:col-span-2"><button type="submit" disabled={create.isPending||!draft.titleId||!draft.name.trim()||!draft.productionType} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{create.isPending?"Creating…":"Create production project"}</button></div>
    </form>
    {projectsQ.isPending?<p className="text-sm text-muted">Loading production projects…</p>:null}
    {projectsQ.isError?<p role="alert" className="text-sm text-muted">Production projects are unavailable for this Studio organization.</p>:null}
    {projectsQ.isSuccess&&projects.length===0?<p className="text-sm text-muted">No production projects recorded yet.</p>:null}
    <div className="space-y-3">{projects.map(p=><article key={p.id} className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{p.name}</h4><p className="text-xs text-muted">{p.title_name||"No title linked"} · {p.production_type.replaceAll("_"," ")}{p.project_code?" · "+p.project_code:""}</p><p className="mt-1 text-xs text-muted">{p.planned_start_date||"Start not set"} → {p.planned_end_date||"End not set"}{p.primary_location?" · "+p.primary_location:""}</p></div><span className="rounded-full border border-line px-3 py-1 text-xs">{p.status.replaceAll("_"," ")}</span></div>
      <div className="mt-3 flex flex-wrap gap-2">{(p.status==="PRE_PRODUCTION"?["IN_PRODUCTION","ON_HOLD"]:p.status==="IN_PRODUCTION"?["WRAP","ON_HOLD"]:p.status==="WRAP"?["POST_PRODUCTION","ON_HOLD"]:p.status==="POST_PRODUCTION"?["COMPLETED","ON_HOLD"]:p.status==="ON_HOLD"?["PRE_PRODUCTION","IN_PRODUCTION","WRAP","POST_PRODUCTION"]:[]).map(next=><button key={next} disabled={update.isPending} onClick={()=>update.mutate({projectId:p.id,status:next as (typeof statuses)[number]})} className="rounded-full border border-line px-3 py-2 text-xs">Move to {next.replaceAll("_"," ")}</button>)}</div>
    </article>)}</div>
  </section>;
}

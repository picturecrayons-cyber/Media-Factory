import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkflowDesk } from "@/components/bridge/workflow-desk";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/admin/licensing")({ component: AdminLicensing });

const PRODUCTION_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

function AdminLicensing() {
  return <RequireBridge allow="super_admin">{(actor) => <BridgeShell actor={actor} title="Licensing Control"><LicensingBody actor={actor}/></BridgeShell>}</RequireBridge>;
}

function LicensingBody({actor}:{actor:import("@/lib/bridge/session").BridgeActor}) {
  const [selectedId,setSelectedId]=useState("");
  const query=useQuery({queryKey:["bridge-titles"],queryFn:()=>listTitles(),retry:1});
  if(query.isPending) return <p className="p-6 text-sm text-muted">Loading title licensing records…</p>;
  if(query.isError) return <section role="alert" className="rounded-2xl border border-line p-6"><p className="font-semibold">Licensing records unavailable.</p><button className="mt-3 rounded border border-line px-3 py-2 text-sm" onClick={()=>void query.refetch()}>Retry</button></section>;
  const titles=query.data.titles.filter(t=>PRODUCTION_TITLE_IDS.has(t.id));
  const selected=titles.find(t=>t.id===selectedId)??titles[0];
  return <div className="space-y-6">
    <header className="rounded-2xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Internal licensing workflow</p>
      <h2 className="mt-1 font-display text-3xl font-semibold">Rights, Legal & Licensing</h2>
      <p className="mt-2 text-sm text-muted">One persisted title workflow: owner evidence and acceptance → independent Legal findings → separate Super Admin final approval. A licensing decision does not itself publish to Loop.</p>
    </header>
    <section className="grid gap-2 sm:grid-cols-3">
      {titles.map(t=><button key={t.id} type="button" onClick={()=>setSelectedId(t.id)} aria-pressed={selected?.id===t.id} className={"rounded-xl border p-4 text-left "+(selected?.id===t.id?"border-accent bg-elevated":"border-line bg-surface")}>
        <span className="block font-semibold">{t.name}</span><span className="mt-1 block text-xs text-muted">{t.language} · {t.status.replaceAll("_"," ")}</span>
      </button>)}
    </section>
    {selected?<WorkflowDesk key={selected.id} title={selected} actor={actor}/>:<p className="rounded-xl border border-line p-5 text-sm text-muted">No production titles were returned. No empty catalogue is inferred.</p>}
  </div>;
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { hasPermission } from "@/lib/bridge/rbac";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listArchivedTitles, restoreTitle } from "@/lib/bridge/titles";

export const Route = createFileRoute("/workspace")({ component: Workspace });

function Workspace() {
  const [query,setQuery]=useState("");
  const search=useMemo(()=>query.trim(),[query]);
  return <RequireBridge allow="workspace">{(actor)=>{
    const canCreate=hasPermission(actor,"title.create");
    return <BridgeShell actor={actor} title="Titles">
      <div className="space-y-5">
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-xl font-semibold">Title library</h2>
              <p className="mt-1 text-sm text-muted">Search and open the canonical Bridge record for every title.</p>
            </div>
            {canCreate?<div className="flex flex-wrap gap-2"><Link to="/submit-film" className="rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg">New Finished Film</Link>{actor.accountType === "studio" && !actor.internalRole ? <Link to="/submit-concept" className="rounded-full border border-line px-5 py-2 text-sm font-semibold">Story / Concept</Link> : null}</div>:null}
          </div>
          <input aria-label="Search titles" value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Search titles…" className="mt-5 h-10 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm sm:max-w-md" />
        </section>
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6"><TitleList empty="No titles available for this workspace." query={search} /></section>
        {actor.internalRole === "super_admin" ? <ArchivedTitles /> : null}
      </div>
    </BridgeShell>;
  }}</RequireBridge>;
}
function ArchivedTitles() {
  const qc = useQueryClient();
  const archivedQ = useQuery({
    queryKey: ["bridge-archived-titles"],
    queryFn: () => listArchivedTitles(),
  });
  const restore = useMutation({
    mutationFn: (id: string) => restoreTitle({ data: { id } }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bridge-archived-titles"] }),
        qc.invalidateQueries({ queryKey: ["bridge-titles"] }),
      ]);
    },
  });
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <h2 className="font-display text-lg font-semibold">Archived titles</h2>
      <p className="mt-1 text-sm text-muted">Archived records and their files are retained. Only Super Admin can restore them.</p>
      {archivedQ.isPending ? <p className="mt-3 text-sm text-muted">Loading archive…</p> : null}
      {archivedQ.isError ? <p role="alert" className="mt-3 text-sm text-red-600">Archive unavailable: {archivedQ.error.message}</p> : null}
      {!archivedQ.isPending && !archivedQ.isError && (archivedQ.data?.titles.length ?? 0) === 0 ? <p className="mt-3 text-sm text-muted">No archived titles.</p> : null}
      <ul className="mt-3 divide-y divide-line">
        {(archivedQ.data?.titles ?? []).map((title) => (
          <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <Link to="/title/$id" params={{ id: title.id }} className="font-medium hover:text-accent">{title.name}</Link>
              <p className="text-xs text-muted">{title.status} · Archived {title.archivedAt ? new Date(title.archivedAt).toLocaleString() : ""}</p>
            </div>
            <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(title.id)} className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">
              {restore.isPending ? "Restoring…" : "Restore"}
            </button>
          </li>
        ))}
      </ul>
      {restore.isError ? <p role="alert" className="mt-2 text-sm text-red-600">{restore.error.message}</p> : null}
    </section>
  );
}

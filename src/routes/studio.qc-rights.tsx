import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/studio/qc-rights")({ component: StudioQcRights });
const REVIEW_STAGES = new Set(["QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY"]);

function StudioQcRights() {
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="QC & Rights"><ReviewBody actor={actor} /></BridgeShell>}</RequireBridge>;
}

function ReviewBody({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const query = useQuery({ queryKey: ["bridge-titles", actor.userId, actor.organizationId], queryFn: () => listTitles(), staleTime: 30_000, retry: 1 });
  const titles = (query.data?.titles ?? []).filter((title) => !title.archivedAt && REVIEW_STAGES.has(title.status));
  return <div className="space-y-5">
    <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-display text-xl font-semibold">Review status</h2><p className="mt-1 text-sm text-muted">This page reports the current Bridge title workflow status. Detailed QC findings, legal evidence and rights decisions remain visible only through the permissions enforced by each title workspace.</p></section>
    {query.isPending ? <p className="text-sm text-muted">Loading review statuses…</p> : query.isError ? <div role="alert" className="rounded-xl border border-line p-4 text-sm">Review statuses are unavailable. <button className="font-semibold text-accent underline" onClick={() => void query.refetch()}>Retry</button></div> : titles.length === 0 ? <div className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">No Studio titles are currently in QC, Rights Review or Licensing Ready.</div> : <ul className="divide-y divide-line rounded-xl border border-line bg-surface">{titles.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div><Link to="/title/$id" params={{id:title.id}} className="font-semibold hover:text-accent">{title.name}</Link><p className="mt-1 text-xs text-muted">{title.language}{title.year ? ` · ${title.year}` : ""}</p></div><span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{title.status.replaceAll("_", " ")}</span></li>)}</ul>}
    <p className="text-xs text-muted">Studio users cannot self-approve QC, Legal, rights grants or Loop publication. Submit evidence through the title workspace; authorized reviewers make approval decisions.</p>
  </div>;
}

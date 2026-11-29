import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleGallery } from "@/components/bridge/title-gallery";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/studio/films")({ component: StudioFilms });

function StudioFilms() {
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="Finished Films"><FilmsBody actor={actor} /></BridgeShell>}</RequireBridge>;
}

function FilmsBody({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const query = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    staleTime: 30_000,
    retry: 1,
  });
  const films = useMemo(() => (query.data?.titles ?? []).filter((title) => {
    if (title.archivedAt) return false;
    const matchesSearch = !search.trim() || `${title.name} ${title.language} ${title.year ?? ""}`.toLowerCase().includes(search.trim().toLowerCase());
    const matchesStatus = status === "ALL" || (status === "DRAFT" && title.status === "DRAFT") ||
      (status === "IN_PROGRESS" && ["UPLOADING", "PREPARING"].includes(title.status)) ||
      (status === "QC" && title.status === "QC_REVIEW") ||
      (status === "RIGHTS" && title.status === "RIGHTS_REVIEW") ||
      (status === "APPROVED" && ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status));
    return matchesSearch && matchesStatus;
  }), [query.data?.titles, search, status]);

  return <div className="space-y-5">
    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-display text-xl font-semibold">Your Finished Films</h2><p className="mt-1 text-sm text-muted">Only titles returned by the Studio-authorized Bridge catalogue are shown. Internal QA records and Story / Concept submissions are excluded by server-side classification.</p></div>
        <Link to="/submit-film" className="rounded-full bg-fg px-4 py-2 text-sm font-semibold text-bg">New Finished Film</Link>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
        <input aria-label="Search finished films" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by title, language or year" className="h-10 rounded-lg border border-line bg-bg px-3 text-sm" />
        <select aria-label="Filter finished films by status" value={status} onChange={(event) => setStatus(event.target.value)} className="h-10 rounded-lg border border-line bg-bg px-3 text-sm">
          <option value="ALL">All statuses</option><option value="DRAFT">Draft</option><option value="IN_PROGRESS">In progress</option><option value="QC">QC Review</option><option value="RIGHTS">Rights Review</option><option value="APPROVED">Licensed / Published stages</option>
        </select>
      </div>
    </section>
    {query.isPending ? <p className="py-6 text-sm text-muted">Loading authorized Studio films…</p> : query.isError ? <div role="alert" className="rounded-xl border border-line p-4 text-sm">Finished films could not be loaded. <button className="font-semibold text-accent underline" onClick={() => void query.refetch()}>Retry</button></div> : <TitleGallery titles={films} empty="No finished films match this view. New submissions will appear after Bridge accepts them." />}
  </div>;
}

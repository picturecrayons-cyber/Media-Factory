import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleGallery } from "@/components/bridge/title-gallery";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="Studio Home"><StudioHome actor={actor} /></BridgeShell>}</RequireBridge>;
}

function StudioHome({ actor }: { actor: { userId: string; organizationId?: string | null; organizationName?: string | null; displayName?: string } }) {
  const titlesQ = useQuery({ queryKey: ["bridge-titles", actor.userId, actor.organizationId], queryFn: () => listTitles(), staleTime: 30_000, retry: 1 });
  const [filmFilter, setFilmFilter] = useState("ALL");
  const titles = titlesQ.data?.titles ?? [];
  const active = titles.filter((title) => !title.archivedAt);
  const visibleFilms = active.filter((title) => {
    if (filmFilter === "DRAFT") return title.status === "DRAFT";
    if (filmFilter === "IN_PROGRESS") return ["UPLOADING", "PREPARING"].includes(title.status);
    if (filmFilter === "QC") return title.status === "QC_REVIEW";
    if (filmFilter === "RIGHTS") return title.status === "RIGHTS_REVIEW";
    if (filmFilter === "LICENSED") return ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status);
    return true;
  });
  const inProgress = active.filter((title) => ["DRAFT","UPLOADING","PREPARING","QC_REVIEW","RIGHTS_REVIEW"].includes(title.status)).length;
  const ready = active.filter((title) => ["LICENSING_READY","LIVE_FOR_BUYERS","IN_NEGOTIATION","LICENSED","DELIVERED"].includes(title.status)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <section className="rounded-3xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Your studio workspace</p>
            <h2 className="mt-2 font-display text-3xl font-semibold">{actor.organizationName || actor.displayName || "Studio Home"}</h2>
            <p className="mt-2 text-sm text-muted">One place for your films, stories, secure files and Bridge updates.</p>
          </div>
          <Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Updates & Deliveries</Link>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">My titles</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : active.length}</p></div>
          <div className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">In progress</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : inProgress}</p></div>
          <div className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">Licensing / live stages</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : ready}</p></div>
        </div>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link to="/submit-film" className="rounded-full bg-fg px-5 py-3 text-sm font-semibold text-bg">+ Submit Finished Film</Link>
          <Link to="/submit-concept" className="rounded-full border border-line px-5 py-3 text-sm font-semibold">Submit Story / Concept</Link>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h3 className="font-display text-xl font-semibold">My Finished Films</h3><p className="mt-1 text-sm text-muted">Only films belonging to your Studio account are shown here. Open a card to continue its workspace.</p></div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-medium text-muted">Filter films
              <select aria-label="Filter my finished films" className="ml-2 h-9 rounded-lg border border-line bg-bg px-3 text-sm text-fg" value={filmFilter} onChange={(event) => setFilmFilter(event.target.value)}>
                <option value="ALL">All films</option><option value="DRAFT">Draft</option><option value="IN_PROGRESS">In progress</option><option value="QC">QC</option><option value="RIGHTS">Rights</option><option value="LICENSED">Licensed / Live</option>
              </select>
            </label>
            <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open all titles →</Link>
          </div>
        </div>
        {titlesQ.isPending ? <p className="py-5 text-sm text-muted">Loading your titles…</p> : titlesQ.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Your title gallery is unavailable. <button type="button" className="font-semibold text-accent underline" onClick={()=>void titlesQ.refetch()}>Retry</button></p> : <TitleGallery titles={visibleFilms} empty="Your finished-film submissions will appear here." />}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-2xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Bridge handles the process</p>
          <h3 className="mt-1 font-display text-xl font-semibold">Your work stays protected and traceable</h3>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li>• Secure file storage and verification</li>
            <li>• QC, Rights and Legal review tracking</li>
            <li>• Controlled buyer access and authorized delivery</li>
            <li>• Activity history for your title</li>
          </ul>
        </article>
        <article className="rounded-2xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Optional professional support</p>
          <h3 className="mt-1 font-display text-xl font-semibold">Need help preparing your title?</h3>
          <p className="mt-2 text-sm text-muted">Bridge can recommend artwork, subtitles, post-production, rights documentation or distribution support based on your title package. Service requests are optional and never affect QC, Rights, Legal or publication decisions.</p>
          <p className="mt-3 text-xs text-muted">Only services with confirmed availability and approved quotations should be offered for purchase. Enquiry and quotation activation is pending verified service-catalogue and pricing configuration.</p>
        </article>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Production & DIT tools</summary>
          <p className="mt-2 text-sm text-muted">Specialist media handover tools are available when your production team needs them.</p>
          <div className="mt-4"><DitAgentDesk actor={actor} /></div>
        </details>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-5">
        <details>
          <summary className="cursor-pointer text-sm font-semibold">My Stories &amp; Concepts</summary>
          <div className="mt-3"><MyStoryConcepts /></div>
        </details>
      </section>
    </div>
  );
}

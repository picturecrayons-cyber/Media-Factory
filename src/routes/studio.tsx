import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/studio")({ component: Studio });

const ACTIVE_WORK = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);

const comingSoonModules = [
  ["Productions", "Project tracking and milestones."],
  ["Schedule", "Shared production and delivery calendar."],
  ["Statements", "Verified studio settlements."],
  ["Insights", "Verified portfolio performance."],
] as const;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Desk">
          <StudioDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioDashboard({ actor }: { actor: { userId: string; displayName: string; organizationName?: string | null; organizationId?: string | null } }) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId ?? null],
    queryFn: () => listTitles(),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const activeWork = titles.filter((title) => ACTIVE_WORK.has(title.status)).length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const filteredTitles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return titles.filter((title) => {
      const matchesSearch = !q || [title.name, title.language, title.year, title.contentType].some((value) => String(value ?? "").toLowerCase().includes(q));
      const matchesStatus = statusFilter === "ALL" || (statusFilter === "ACTIVE" ? ACTIVE_WORK.has(title.status) : statusFilter === "LIVE" ? LIVE.has(title.status) : title.status === statusFilter);
      return matchesSearch && matchesStatus;
    });
  }, [titles, search, statusFilter]);

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-16">
      <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
            <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
            <p className="mt-1 text-sm text-muted">Your studio titles, team access and production handover.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="#studio-titles" className="inline-flex min-h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-bg hover:opacity-90">Open title desk</a>
            <Link to="/deliveries" className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-sm font-semibold hover:border-accent">Deliveries</Link>
          </div>
        </div>
        <nav aria-label="Studio workspace shortcuts" className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          <a href="#studio-titles" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Titles</a>
          <a href="#studio-submit" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Submit</a>
          <a href="#studio-members" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Members</a>
          <a href="#studio-operations" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">DIT Agent</a>
          <Link to="/account" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Account</Link>
        </nav>
      </header>

      <section aria-label="Studio title overview" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Studio overview</h2>
          <button type="button" onClick={() => void titlesQ.refetch()} disabled={titlesQ.isFetching} className="text-xs font-semibold text-accent underline disabled:opacity-50">{titlesQ.isFetching ? "Refreshing…" : "Refresh data"}</button>
        </div>
        {titlesQ.isPending ? <p role="status" className="text-sm text-muted">Loading authorized Studio titles…</p> : null}
        {titlesQ.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-sm"><span>Studio title data is unavailable. No counts are shown.</span><button type="button" onClick={() => void titlesQ.refetch()} className="font-semibold text-accent underline">Try again</button></div> : null}
        {!titlesQ.isPending && !titlesQ.isError ? (
          <div className="grid grid-cols-3 gap-3">
            <Metric label="Studio titles" value={titles.length} />
            <Metric label="In progress" value={activeWork} />
            <Metric label="Live / licensed" value={live} />
          </div>
        ) : null}
      </section>

      <section id="studio-titles" className="scroll-mt-24 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Studio catalogue</p><h2 className="mt-1 font-display text-xl font-semibold">Finished films</h2><p className="mt-1 text-xs text-muted">Only title records authorized for this Studio account are displayed.</p></div>
          <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open full workspace →</Link>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="min-w-0 flex-1"><span className="sr-only">Search Studio titles</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search titles, language or year…" className="h-11 w-full rounded-xl border border-line-strong bg-surface px-4 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" /></label>
          <label><span className="sr-only">Filter Studio titles by status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3 text-sm sm:w-52"><option value="ALL">All statuses</option><option value="ACTIVE">In progress</option><option value="LIVE">Live / licensed</option><option value="DRAFT">Draft</option><option value="RIGHTS_REVIEW">Rights review</option><option value="QC_REVIEW">QC review</option></select></label>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          {titlesQ.isPending ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-label="Loading Studio title gallery">{Array.from({ length: 5 }, (_, index) => <div key={index} className="overflow-hidden rounded-xl border border-line"><div className="aspect-[2/3] animate-pulse bg-elevated" /><div className="space-y-2 p-3"><div className="h-3 w-4/5 animate-pulse rounded bg-elevated" /><div className="h-2 w-1/2 animate-pulse rounded bg-elevated" /></div></div>)}</div> : null}
          {titlesQ.isError ? <p className="text-sm text-muted">Gallery hidden until authorized Studio title data is available.</p> : null}
          {!titlesQ.isPending && !titlesQ.isError ? <TitleList records={filteredTitles} empty={search || statusFilter !== "ALL" ? "No films match these filters." : "No finished films are available to this Studio account yet."} /> : null}
        </div>
        {search || statusFilter !== "ALL" ? <button type="button" onClick={() => { setSearch(""); setStatusFilter("ALL"); }} className="text-xs font-semibold text-accent underline">Clear filters</button> : null}
      </section>

      <section id="studio-submit" className="scroll-mt-24 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Two separate submission paths</p><h2 className="mt-1 font-display text-xl font-semibold">New submission</h2></div>
        <NewSubmissionPanel />
      </section>

      <section id="studio-concepts" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted">Separate network workflow</p><h2 className="mt-1 font-display text-lg font-semibold">Story / Concept submissions</h2></div><span className="rounded-full border border-line px-3 py-1 text-[10px] font-semibold uppercase text-muted">Not a film title</span></div>
        <MyStoryConcepts />
      </section>

      <section id="studio-members" className="scroll-mt-24 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Organization access</p><h2 className="mt-1 font-display text-xl font-semibold">Members & roles</h2><p className="mt-1 text-xs text-muted">Verified membership records only. Role changes remain disabled.</p></div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5"><StudioMemberDesk /></div>
      </section>

      <section id="studio-operations" className="scroll-mt-24 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Production operations</p><h2 className="mt-1 font-display text-xl font-semibold">Studio DIT Agent</h2><p className="mt-1 text-xs text-muted">Camera-card manifest · Primary and Recovery verification · Operator sign-off.</p></div>
        <DitAgentDesk actor={actor} />
      </section>

      <section className="space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-muted">Workspace roadmap</p><h2 className="mt-1 font-display text-lg font-semibold">More studio tools</h2></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {comingSoonModules.map(([name, description]) => <article key={name} className="rounded-xl border border-dashed border-line p-4"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{name}</h3><span className="text-[10px] font-semibold uppercase text-muted">Coming soon</span></div><p className="mt-2 text-xs text-muted">{description}</p></article>)}
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-muted"><p>Bridge authorizes. Loop delivers. Studio submission does not grant publication or playback.</p><Link to="/account" className="font-semibold hover:text-fg">Studio account →</Link></footer>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <article className="rounded-xl border border-line bg-surface p-4"><p className="text-xs font-medium text-muted">{label}</p><p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p></article>;
}

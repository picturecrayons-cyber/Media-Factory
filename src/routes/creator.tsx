import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator Desk">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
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
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const filteredTitles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return titles.filter((title) => {
      const matchesSearch = !q || [title.name, title.language, title.year, title.contentType].some((value) => String(value ?? "").toLowerCase().includes(q));
      const matchesStatus = statusFilter === "ALL" || (statusFilter === "IN_PROGRESS" ? IN_PROGRESS.has(title.status) : statusFilter === "LIVE" ? LIVE.has(title.status) : title.status === statusFilter);
      return matchesSearch && matchesStatus;
    });
  }, [titles, search, statusFilter]);
  const recent = [...titles].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3);

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-16">
      <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator Desk</p>
            <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">Your films. One clear workspace.</h2>
            <p className="mt-1 text-sm text-muted">Submit, track and manage the titles authorized for your account.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="#submit" className="inline-flex min-h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-bg hover:opacity-90">＋ New submission</a>
            <Link to="/account" className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-sm font-semibold hover:border-accent">Account</Link>
          </div>
        </div>
        <nav aria-label="Creator shortcuts" className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          <a href="#titles" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">My titles</a>
          <a href="#submit" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Submit</a>
          <a href="#activity" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Updates</a>
          <a href="#concepts" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">My concepts</a>
          <a href="#statements" className="rounded-full border border-line px-3 py-2 text-xs font-medium hover:border-accent">Statements</a>
        </nav>
      </header>

      <section aria-label="Creator overview" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Your catalogue</h2>
          <button type="button" onClick={() => void titlesQ.refetch()} disabled={titlesQ.isFetching} className="text-xs font-semibold text-accent underline disabled:opacity-50">{titlesQ.isFetching ? "Refreshing…" : "Refresh data"}</button>
        </div>
        {titlesQ.isPending ? <p role="status" className="text-sm text-muted">Loading your title records…</p> : null}
        {titlesQ.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-sm"><span>Title data is temporarily unavailable. No counts are shown.</span><button type="button" onClick={() => void titlesQ.refetch()} className="font-semibold text-accent underline">Try again</button></div> : null}
        {!titlesQ.isPending && !titlesQ.isError ? (
          <div className="grid grid-cols-3 gap-3">
            <Metric label="My titles" value={titles.length} />
            <Metric label="In progress" value={inProgress} />
            <Metric label="Live / licensed" value={live} />
          </div>
        ) : null}
      </section>

      <section id="titles" className="scroll-mt-24 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Catalogue</p><h2 className="mt-1 font-display text-xl font-semibold">My Titles</h2></div>
          <span className="text-xs text-muted">{filteredTitles.length} shown</span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="min-w-0 flex-1"><span className="sr-only">Search titles</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title, language or year…" className="h-11 w-full rounded-xl border border-line-strong bg-surface px-4 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" /></label>
          <label><span className="sr-only">Filter titles by status</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3 text-sm sm:w-52"><option value="ALL">All statuses</option><option value="IN_PROGRESS">In progress</option><option value="LIVE">Live / licensed</option><option value="DRAFT">Draft</option><option value="RIGHTS_REVIEW">Rights review</option><option value="QC_REVIEW">QC review</option></select></label>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          {titlesQ.isError ? <p className="text-sm text-muted">Gallery hidden until authorized title data is available.</p> : titlesQ.isPending ? <p className="text-sm text-muted">Loading title gallery…</p> : <TitleList records={filteredTitles} empty={search || statusFilter !== "ALL" ? "No titles match these filters." : "No titles are available for this account yet. Create your first finished-film title to begin."} />}
        </div>
        {search || statusFilter !== "ALL" ? <button type="button" onClick={() => { setSearch(""); setStatusFilter("ALL"); }} className="text-xs font-semibold text-accent underline">Clear filters</button> : null}
      </section>

      <section id="submit" className="scroll-mt-24 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Choose your path</p><h2 className="mt-1 font-display text-xl font-semibold">New submission</h2></div>
        <NewSubmissionPanel />
      </section>

      <section id="concepts" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted">Separate network workflow</p><h2 className="mt-1 font-display text-lg font-semibold">My Story / Concept submissions</h2></div><span className="rounded-full border border-line px-3 py-1 text-[10px] font-semibold uppercase text-muted">Not a film title</span></div>
        <MyStoryConcepts />
      </section>

      <section id="activity" className="scroll-mt-24 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-accent">Activity</p><h2 className="mt-1 font-display text-xl font-semibold">Recent updates</h2></div>
        {titlesQ.isPending ? <p className="text-sm text-muted">Loading activity…</p> : null}
        {titlesQ.isError ? <p className="rounded-xl border border-line p-4 text-sm text-muted">Updates unavailable while title records cannot be loaded.</p> : null}
        {!titlesQ.isPending && !titlesQ.isError && recent.length ? <ul className="divide-y divide-line rounded-xl border border-line bg-surface">{recent.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><div className="min-w-0"><Link to="/title/$id" params={{ id: title.id }} className="font-medium hover:text-accent">{title.name}</Link><p className="text-xs text-muted">Updated {formatDate(title.updatedAt)}</p></div><StatusChip status={title.status} /></li>)}</ul> : null}
        {!titlesQ.isPending && !titlesQ.isError && !recent.length ? <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No title updates yet.</p> : null}
      </section>

      <section id="statements" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5">
        <div className="max-w-2xl"><p className="text-xs font-semibold uppercase tracking-wider text-muted">Creator finance</p><h2 className="mt-1 font-display text-lg font-semibold">Statements</h2><p className="mt-1 text-sm text-muted">Available only when creator-payable ledger and reconciliation evidence are connected.</p></div>
        <span className="rounded-full border border-line px-3 py-2 text-xs font-semibold text-muted">Not connected · Not verified</span>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-muted"><p>Bridge authorizes. Loop delivers. Submission never grants publication or playback.</p><Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link></footer>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <article className="rounded-xl border border-line bg-surface p-4"><p className="text-xs font-medium text-muted">{label}</p><p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p></article>;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "date unavailable" : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

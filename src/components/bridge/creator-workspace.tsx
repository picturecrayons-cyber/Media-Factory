import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { listTitles } from "@/lib/bridge/titles";

export type CreatorSection = "overview" | "titles" | "add-title" | "assets" | "activity" | "statements";

const NAV = [
  { label: "Overview", to: "/creator", section: "overview" },
  { label: "My Titles", to: "/creator/titles", section: "titles" },
  { label: "Add Title", to: "/creator/add-title", section: "add-title" },
  { label: "Assets & Review", to: "/creator/assets", section: "assets" },
  { label: "Activity", to: "/creator/activity", section: "activity" },
  { label: "Statements", to: "/creator/statements", section: "statements" },
] as const;

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

export function CreatorWorkspacePage({ section }: { section: CreatorSection }) {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator workspace">
          <CreatorWorkspaceContent section={section} actorName={actor.displayName} userId={actor.userId} organizationId={actor.organizationId} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorWorkspaceContent({ section, actorName, userId, organizationId }: { section: CreatorSection; actorName: string; userId: string; organizationId?: string | null }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", userId, organizationId ?? null],
    queryFn: () => listTitles(),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const recent = useMemo(() => [...titles].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 8), [titles]);
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const licensingReady = titles.filter((title) => title.status === "LICENSING_READY").length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const [search, setSearch] = useState("");
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? titles.filter((t) => `${t.name} ${t.language} ${t.year ?? ""}`.toLowerCase().includes(q)) : titles;
  }, [titles, search]);

  const pageTitle: Record<CreatorSection, string> = {
    overview: "Overview",
    titles: "My Titles",
    "add-title": "Add Title",
    assets: "Assets & Review",
    activity: "Activity",
    statements: "Statements",
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-16">
      <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator Desk</p>
            <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">Your films. Your workspace.</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">Manage your titles, metadata, secure assets and review progress. Rights and release decisions remain with the authorized Bridge reviewers.</p>
            <p className="mt-2 text-xs text-muted">{actorName}</p>
          </div>
          <Link to="/creator/add-title" className="inline-flex min-h-10 items-center rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">+ Add title</Link>
        </div>
        <nav aria-label="Creator workspace pages" className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          {NAV.map((item) => (
            <Link key={item.section} to={item.to} aria-current={section === item.section ? "page" : undefined}
              className={`rounded-full border px-3 py-2 text-xs font-medium transition ${section === item.section ? "border-accent bg-accent/10 text-fg" : "border-line text-muted hover:border-accent hover:text-fg"}`}>
              {item.label}
            </Link>
          ))}
        </nav>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Creator workspace</p><h2 className="mt-1 font-display text-xl font-semibold">{pageTitle[section]}</h2></div>
        <div className="flex items-center gap-3 text-xs text-muted">
          <span>{titlesQ.isFetching && !titlesQ.isPending ? "Refreshing…" : "Live account data"}</span>
          <button type="button" onClick={() => void titlesQ.refetch()} disabled={titlesQ.isFetching} className="font-semibold text-accent underline disabled:opacity-50">Refresh</button>
        </div>
      </div>

      {titlesQ.isPending ? <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your title records…</p> : null}
      {titlesQ.isError ? <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm"><p>Your title records could not be loaded. Data is hidden until Bridge responds.</p><button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 font-semibold text-accent underline">Try again</button></div> : null}

      {!titlesQ.isPending && !titlesQ.isError && section === "overview" ? (
        <>
          <section aria-label="Title overview" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Metric label="My titles" value={titles.length} /><Metric label="In progress" value={inProgress} /><Metric label="Licensing ready" value={licensingReady} /><Metric label="Live / licensed" value={live} />
          </section>
          <section className="rounded-2xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p><h3 className="mt-1 font-display text-lg font-semibold">Recently updated titles</h3></div><Link to="/creator/titles" className="text-sm font-semibold text-accent hover:underline">View all titles →</Link></div>
            <div className="mt-4"><TitleList records={recent} empty="No titles are available for this account yet." /></div>
          </section>
          <section className="rounded-2xl border border-line bg-surface p-5"><h3 className="font-semibold">Next step</h3><p className="mt-1 text-sm text-muted">Open a title to manage its metadata, assets and review progress. Submitting a title does not approve QC, ownership, licensing or publication.</p><Link to="/creator/add-title" className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline">Add a title →</Link></section>
        </>
      ) : null}

      {!titlesQ.isPending && !titlesQ.isError && section === "titles" ? (
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">Only titles authorized for your account are shown.</p></div><Link to="/creator/add-title" className="text-sm font-semibold text-accent hover:underline">Create a title →</Link></div>
          <label className="mt-4 block text-sm">Search your titles<input aria-label="Search your titles" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title, language or year…" className="mt-1 h-11 w-full max-w-xl rounded-lg border border-line-strong bg-elevated px-3" /></label>
          <div className="mt-5"><TitleList records={filtered} empty={search ? "No authorized titles match this search." : "No titles are available for this account yet. Create your first title to begin."} /></div>
        </section>
      ) : null}

      {section === "add-title" ? (
        <section className="space-y-3"><p className="max-w-3xl text-sm text-muted">Choose a submission workflow. A finished-film record and a Story / Concept submission remain separate. Submission does not approve QC, ownership, licensing or publication.</p><NewSubmissionPanel /></section>
      ) : null}

      {!titlesQ.isPending && !titlesQ.isError && section === "assets" ? (
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <p className="max-w-3xl text-sm text-muted">Select one of your authorized titles to open its secure workspace. Asset versions, upload verification, QC and rights feedback remain title-scoped.</p>
          <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
            {titles.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="min-w-0"><Link to="/title/$id" params={{ id: title.id }} className="font-semibold hover:text-accent">{title.name}</Link><p className="mt-1 text-xs text-muted">{[title.contentType, title.language, title.year].filter(Boolean).join(" · ")}</p></div><div className="flex items-center gap-3"><StatusChip status={title.status} /><Link to="/title/$id" params={{ id: title.id }} className="text-sm font-semibold text-accent hover:underline">Open workspace →</Link></div></li>)}
            {!titles.length ? <li className="p-4 text-sm text-muted">No authorized titles are available yet.</li> : null}
          </ul>
        </section>
      ) : null}

      {!titlesQ.isPending && !titlesQ.isError && section === "activity" ? (
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6"><p className="text-sm text-muted">Recent updates for titles authorized to your account.</p><ul className="mt-4 divide-y divide-line rounded-xl border border-line">{recent.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><div className="min-w-0"><Link to="/title/$id" params={{ id: title.id }} className="font-medium hover:text-accent">{title.name}</Link><p className="text-xs text-muted">Updated {formatDate(title.updatedAt)}</p></div><StatusChip status={title.status} /></li>)}{!recent.length ? <li className="p-4 text-sm text-muted">No title updates yet.</li> : null}</ul></section>
      ) : null}

      {section === "statements" ? (
        <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6"><p className="text-xs font-semibold uppercase tracking-widest text-muted">Creator finance</p><h3 className="mt-1 font-display text-lg font-semibold">Statements</h3><p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">Creator earnings and downloadable statements appear only when verified creator-payable ledger and reconciliation data are connected. Title licensing values are not creator earnings.</p><p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm font-semibold text-muted">Statement feed: not connected / not verified</p></section>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted"><p>Creator access is limited to your authorized records. QC, Legal and publishing approvals remain separate.</p><Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link></footer>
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

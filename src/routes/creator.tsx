import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { listTitles } from "@/lib/bridge/titles";
import { CreateTitleForm } from "@/components/bridge/title-desk";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

const SECTIONS = [
  ["Overview", "overview"],
  ["My Titles", "titles"],
  ["Add New Title", "add"],
  ["Metadata & Credits", "metadata"],
  ["Rights & Ownership", "rights"],
  ["My Assets", "assets"],
  ["Review & Corrections", "review"],
  ["Delivery Status", "delivery"],
  ["Activity", "activity"],
] as const;

type Section = (typeof SECTIONS)[number][1];

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator Workspace">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}


function CreatorDashboard({ actor }: {
  actor: { userId: string; displayName?: string; organizationName?: string | null; organizationId?: string | null };
}) {
  const [active, setActive] = useState<(typeof SECTIONS)[number][1]>("overview");
  const titlesQ = useQuery({
    queryKey: ["bridge-creator-titles", actor.userId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status));
  const licensingReady = titles.filter((title) => title.status === "LICENSING_READY");
  const live = titles.filter((title) => LIVE.has(title.status));
  const recent = [...titles].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 5);

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-12">
      <header className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="border-b border-line bg-elevated px-5 py-4 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Creator Desk</p>
          <h2 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">
            {actor.organizationName || actor.displayName || "Creator"}
          </h2>
          <p className="mt-1 text-sm text-muted">Your films, submissions and authorized title workspace</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <div>
            <h1 className="font-display text-xl font-semibold">Your Creator workspace</h1>
            <p className="mt-1 text-sm text-muted">Manage your own title records inside their secure title workspaces.</p>
          </div>
          <Link to="/account" className="inline-flex min-h-10 items-center rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">
            Account & access
          </Link>
        </div>
      </header>

      <nav aria-label="Creator workspace sections" className="flex gap-2 overflow-x-auto rounded-xl border border-line bg-surface p-2">
        {SECTIONS.map(([label, key]) => (
          <button key={key} type="button" aria-current={active === key ? "page" : undefined}
            onClick={() => setActive(key)}
            className={"shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition " + (active === key ? "bg-fg text-bg" : "text-muted hover:bg-elevated hover:text-fg")}>
            {label}
          </button>
        ))}
      </nav>

      {active === "overview" ? (
        <section className="space-y-4" aria-labelledby="creator-overview-heading">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="creator-overview-heading" className="font-display text-2xl font-semibold">Overview</h2>
              <p className="text-sm text-muted">Metrics use only your authenticated Creator title records.</p>
            </div>
            <button type="button" onClick={() => void titlesQ.refetch()} className="text-sm font-semibold text-accent underline">Refresh</button>
          </div>
          {titlesQ.isPending ? <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your title records…</p> :
            titlesQ.isError ? <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
              <p>Title records could not be loaded. Counts and activity are hidden until the data source responds.</p>
              <button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 font-semibold text-accent underline">Retry</button>
            </div> : <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Metric label="My titles" value={titles.length} note="Owner-scoped records" />
                <Metric label="In progress" value={inProgress.length} note="Upload, preparation or review" />
                <Metric label="Licensing ready" value={licensingReady.length} note="Licensing-ready status" />
                <Metric label="Live / licensed" value={live.length} note="Bridge lifecycle status only" />
              </div>
              <div className="rounded-2xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><h3 className="font-display text-xl font-semibold">Recent title activity</h3><p className="mt-1 text-sm text-muted">Latest updates from your own title records.</p></div>
                  <button type="button" onClick={() => setActive("titles")} className="text-sm font-semibold text-accent">Open My Titles →</button>
                </div>
                {recent.length ? <ul className="mt-4 divide-y divide-line">
                  {recent.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div><Link to="/title/$id" params={{id:title.id}} className="font-semibold hover:text-accent">{title.name}</Link><p className="mt-1 text-xs text-muted">{[title.language,title.year].filter(Boolean).join(" · ") || "Title details"}</p></div>
                    <StatusChip status={title.status} />
                  </li>)}
                </ul> : <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">No titles yet. Add your first finished film to begin.</p>}
              </div>
            </>}
        </section>
      ) : null}

      {active === "titles" || active === "metadata" || active === "rights" || active === "assets" || active === "review" || active === "delivery" ? (
        <section className="space-y-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">{SECTIONS.find(([,key]) => key === active)?.[0]}</h2>
            <p className="mt-1 text-sm text-muted">Open a title to access the actions and information currently available to your Creator account.</p>
          </div>
          {titlesQ.isPending ? <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your titles…</p> :
            titlesQ.isError ? <div role="alert" className="rounded-xl border border-line p-4 text-sm"><p>Your title list is unavailable. No records are assumed.</p><button type="button" className="mt-2 text-accent underline" onClick={() => void titlesQ.refetch()}>Retry</button></div> :
            <div className="rounded-2xl border border-line bg-surface p-5"><TitleList empty="No titles are available for this Creator account yet." cacheScope={"creator:" + actor.userId} /></div>}
          {active === "metadata" || active === "rights" ? <p className="text-xs text-muted">Title actions obey their status and owner checks. Rights declarations remain drafts until verified evidence is reviewed by Legal.</p> : null}
          {active === "assets" ? <p className="text-xs text-muted">Secure files and upload controls stay inside each title workspace. Storage keys are not displayed here.</p> : null}
          {active === "review" ? <p className="text-xs text-muted">Only Creator-visible lifecycle status is shown. Internal QC findings, Legal evidence and reviewer notes remain restricted.</p> : null}
          {active === "delivery" ? <p className="text-xs text-muted">Delivery is available only when Bridge authorization permits it. Upload or review status alone does not publish a title.</p> : null}
        </section>
      ) : null}

      {active === "add" ? (
        <section className="space-y-4">
          <div><h2 className="font-display text-2xl font-semibold">Add New Title</h2><p className="mt-1 text-sm text-muted">A submission creates a Draft record. It does not approve QC, ownership, licensing or publication.</p></div>
          <div className="rounded-2xl border border-line bg-surface p-5"><CreateTitleForm concise /></div>
          <p className="text-xs text-muted">For full credits, synopsis and production details, use the detailed finished-film intake.</p>
          <Link to="/submit-film" className="text-sm font-semibold text-accent underline">Open detailed submission →</Link>
        </section>
      ) : null}

      {active === "activity" ? (
        <section className="space-y-4">
          <div><h2 className="font-display text-2xl font-semibold">Activity</h2><p className="mt-1 text-sm text-muted">Latest status updates from your own title records.</p></div>
          {titlesQ.isPending ? <p role="status" className="text-sm text-muted">Loading activity…</p> :
            titlesQ.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm text-muted">Activity unavailable while title records cannot be verified.</p> :
            recent.length ? <ul className="divide-y divide-line rounded-xl border border-line bg-surface p-4">
              {recent.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><Link to="/title/$id" params={{id:title.id}} className="font-semibold hover:text-accent">{title.name}</Link><p className="mt-1 text-xs text-muted">Updated {formatDate(title.updatedAt)}</p></div>
                <StatusChip status={title.status} />
              </li>)}
            </ul> : <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No activity recorded yet.</p>}
        </section>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Creator access is limited to your own authorized records. QC, Legal and publishing approvals remain separate.</p>
        <Link to="/account" className="font-semibold">Manage account →</Link>
      </footer>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </article>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "date unavailable" :
    date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

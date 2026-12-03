import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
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

const SECTIONS = [
  ["Overview", "overview"],
  ["My Titles", "titles"],
  ["Add New Title", "add"],
  ["Story & Concept", "concept"],
  ["Title Workspace", "workspace"],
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
  const [active, setActive] = useState<Section>("overview");
  const titlesQ = useQuery({
    queryKey: ["bridge-creator-titles", actor.userId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status));
  const licensingReady = titles.filter((title) => title.status === "LICENSING_READY");
  const live = titles.filter((title) => LIVE.has(title.status));
  const recent = [...titles]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 5);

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
        <div className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center sm:px-6">
          <div>
            <h1 className="font-display text-xl font-semibold">Your Creator workspace</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              Manage your own title records. Metadata, media and review actions remain inside the secure title workspace.
            </p>
          </div>
          <Link to="/account" className="inline-flex min-h-10 items-center rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">
            Account & access
          </Link>
        </div>
      </header>

      <nav aria-label="Creator workspace sections" className="flex gap-2 overflow-x-auto rounded-xl border border-line bg-surface p-2">
        {SECTIONS.map(([label, key]) => (
          <button
            key={key}
            type="button"
            aria-current={active === key ? "page" : undefined}
            onClick={() => setActive(key)}
            className={"shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition " + (active === key ? "bg-fg text-bg" : "text-muted hover:bg-elevated hover:text-fg")}
          >
            {label}
          </button>
        ))}
      </nav>

      {active === "overview" ? (
        <section className="space-y-4" aria-labelledby="creator-overview-heading">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="creator-overview-heading" className="font-display text-2xl font-semibold">Overview</h2>
              <p className="text-sm text-muted">Metrics are calculated only from the authenticated Creator account's title query.</p>
            </div>
            <button type="button" onClick={() => void titlesQ.refetch()} className="text-sm font-semibold text-accent underline">Refresh</button>
          </div>
          {titlesQ.isPending ? <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your title records…</p> :
            titlesQ.isError ? <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
              <p>Title records could not be loaded. Counts and activity are hidden until the data source responds.</p>
              <button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 font-semibold text-accent underline">Retry</button>
            </div> : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Metric label="My titles" value={titles.length} note="Owner-scoped records" />
                  <Metric label="In progress" value={inProgress.length} note="Upload, preparation or review" />
                  <Metric label="Licensing ready" value={licensingReady.length} note="Awaiting licensing / delivery steps" />
                  <Metric label="Live / licensed" value={live.length} note="Bridge lifecycle status only" />
                </div>
                <div className="rounded-2xl border border-line bg-surface p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-xl font-semibold">Recent title activity</h3>
                      <p className="mt-1 text-sm text-muted">Latest updates from your own title records.</p>
                    </div>
                    <button type="button" onClick={() => setActive("titles")} className="text-sm font-semibold text-accent">Open My Titles →</button>
                  </div>
                  {recent.length ? <ul className="mt-4 divide-y divide-line">
                    {recent.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <Link to="/title/$id" params={{id:title.id}} className="font-semibold hover:text-accent">{title.name}</Link>
                        <p className="mt-1 text-xs text-muted">{[title.language, title.year].filter(Boolean).join(" · ") || "Title details"}</p>
                      </div>
                      <StatusChip status={title.status} />
                    </li>)}
                  </ul> : <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">No titles yet. Add your first finished-film title to begin.</p>}
                </div>
              </>
            )}
        </section>
      ) : null}

      {active === "titles" ? <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">My Titles</h2>
          <p className="mt-1 text-sm text-muted">Only titles returned by the authenticated Creator title query are shown.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5">
          <TitleList empty="No titles are available for this Creator account yet." />
        </div>
      </section> : null}

      {active === "add" ? <section className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
        <div className="space-y-3">
          <h2 className="font-display text-2xl font-semibold">Add New Title</h2>
          <p className="text-sm text-muted">Create a title record. Submission does not approve QC, ownership, licensing or publication.</p>
          <NewSubmissionPanel />
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5">
          <h3 className="font-display text-xl font-semibold">Submission guidance</h3>
          <p className="mt-2 text-sm text-muted">Finished-film intake creates a canonical title record. Add metadata and assets from the title workspace after submission.</p>
          <button type="button" onClick={() => setActive("concept")} className="mt-4 text-sm font-semibold text-accent">Story & Concept is a separate path →</button>
        </div>
      </section> : null}

      {active === "concept" ? <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">Story & Concept</h2>
          <p className="mt-1 text-sm text-muted">Concept submissions remain separate from finished-film title records and do not create buyer or publication rights.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5"><MyStoryConcepts /></div>
      </section> : null}

      {active === "workspace" ? <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">Title Workspace</h2>
          <p className="mt-1 text-sm text-muted">Choose a title to open its existing metadata, upload and status workspace.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5">
          <TitleList empty="No titles are available for this Creator account yet." />
        </div>
        <p className="text-xs text-muted">Metadata edits and uploads are available only where the current title workflow permits them.</p>
      </section> : null}

      {active === "activity" ? <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">Activity</h2>
          <p className="mt-1 text-sm text-muted">Latest status and update timestamps from your own title records.</p>
        </div>
        {titlesQ.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm text-muted">Activity is unavailable because title records could not be verified.</p> :
          titlesQ.isPending ? <p role="status" className="text-sm text-muted">Loading activity…</p> :
          recent.length ? <ul className="divide-y divide-line rounded-xl border border-line bg-surface p-4">
            {recent.map((title) => <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <Link to="/title/$id" params={{id:title.id}} className="font-semibold hover:text-accent">{title.name}</Link>
                <p className="mt-1 text-xs text-muted">Updated {formatDate(title.updatedAt)}</p>
              </div>
              <StatusChip status={title.status} />
            </li>)}
          </ul> : <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No activity recorded yet.</p>}
      </section> : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Creator access is limited to your own authorized records. QC, Legal and publishing approvals remain separate.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link>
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

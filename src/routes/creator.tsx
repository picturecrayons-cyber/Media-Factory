import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useBridgeRealtimeRefresh } from "@/lib/bridge/use-bridge-realtime-refresh";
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
const BRIDGE_TITLES_REALTIME_KEY = ["bridge-titles"] as const;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator workspace">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const realtime = useBridgeRealtimeRefresh({
    channelName: `creator-titles:${actor.userId}`,
    queryKey: BRIDGE_TITLES_REALTIME_KEY,
  });
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId ?? null],
    queryFn: () => listTitles(),
    staleTime: 0,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const licensingReady = titles.filter((title) => title.status === "LICENSING_READY").length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const recent = [...titles]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 5);

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-16">
      <header id="overview" className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator Desk</p>
            <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              Your films. Your workspace.
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Manage your titles, metadata, secure assets and review progress. Rights and release decisions remain with the authorized Bridge reviewers.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="#add-title" className="inline-flex min-h-10 items-center rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">
              + Add title
            </a>
            <Link to="/account" className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-accent">
              Account
            </Link>
          </div>
        </div>
        <nav aria-label="Creator workspace sections" className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          {[
            ["Overview", "#overview"],
            ["My Titles", "#my-titles"],
            ["Add Title", "#add-title"],
            ["Assets & Review", "#assets-review"],
            ["Activity", "#activity"],
            ["Statements", "#statements"],
          ].map(([label, href]) => (
            <a key={href} href={href} className="rounded-full border border-line px-3 py-2 text-xs font-medium text-muted transition hover:border-accent hover:text-fg">
              {label}
            </a>
          ))}
        </nav>
      </header>

      <section aria-label="Title overview" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold">Overview</h2>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span role="status">{realtime.status === "connected" ? "Live updates connected" : realtime.status === "connecting" ? "Connecting live updates…" : realtime.status === "error" ? "Live updates unavailable · refresh to check latest" : "Live updates offline · refresh to check latest"}</span>
            <button type="button" onClick={() => void titlesQ.refetch()} disabled={titlesQ.isFetching} className="font-semibold text-accent underline disabled:opacity-50">
              Refresh
            </button>
          </div>
        </div>
        {titlesQ.isPending ? <p role="status" className="text-sm text-muted">Loading your title records…</p> : null}
        {titlesQ.isError ? (
          <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
            <p>Your title records could not be loaded. Counts and title data are hidden until Bridge responds.</p>
            <button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 font-semibold text-accent underline">Try again</button>
          </div>
        ) : null}
        {!titlesQ.isPending && !titlesQ.isError ? (
          <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
            <Metric label="My titles" value={titles.length} />
            <Metric label="In progress" value={inProgress} />
            <Metric label="Licensing ready" value={licensingReady} />
            <Metric label="Live / licensed" value={live} />
          </div>
        ) : null}
      </section>

      <section id="my-titles" className="scroll-mt-24 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p>
            <h2 className="mt-1 font-display text-xl font-semibold">My Titles</h2>
            <p className="mt-1 text-sm text-muted">Only titles authorized for your account are shown.</p>
          </div>
          <a href="#add-title" className="text-sm font-semibold text-accent hover:underline">Create a title →</a>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          {titlesQ.isError ? (
            <p className="text-sm text-muted">Title gallery unavailable because the account data could not be loaded.</p>
          ) : titlesQ.isPending ? (
            <p className="text-sm text-muted">Loading title gallery…</p>
          ) : (
            <TitleList records={titles} empty="No titles are available for this account yet. Create your first title to begin." />
          )}
        </div>
      </section>

      <section id="add-title" className="scroll-mt-24 grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(280px,.8fr)]">
        <div className="space-y-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Submission</p>
            <h2 className="mt-1 font-display text-xl font-semibold">Add New Title</h2>
            <p className="mt-1 text-sm text-muted">Create a finished-film record. Submission does not approve QC, ownership, licensing or publication.</p>
          </div>
          <NewSubmissionPanel />
        </div>
        <aside className="space-y-3 rounded-2xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted">Separate workflow</p>
          <h3 className="font-display text-lg font-semibold">Story & Concept</h3>
          <p className="text-sm leading-relaxed text-muted">Concept submissions remain separate from finished-film title records and licensing assets.</p>
          <MyStoryConcepts />
        </aside>
      </section>

      <section id="assets-review" className="scroll-mt-24 grid gap-3 md:grid-cols-2">
        <InfoPanel title="Metadata & Credits" description="Open a title to review the metadata and credits fields enabled for your account." href="#my-titles" action="Open my titles" />
        <InfoPanel title="Rights & Ownership" description="Provide requested ownership evidence. Attestations do not replace signed chain-of-title documents or Legal verification." href="#my-titles" action="Review title records" />
        <InfoPanel title="My Assets & Uploads" description="Upload status, verified file details and asset versions are shown inside each title's secure workspace." href="#my-titles" action="Open title assets" />
        <InfoPanel title="Review & Delivery" description="Track QC and rights feedback. Delivery appears only after the required Bridge authorization." href="#my-titles" action="View title status" />
      </section>

      <section id="activity" className="scroll-mt-24 space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Activity</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Recent Title Updates</h2>
        </div>
        {titlesQ.isPending ? <p className="text-sm text-muted">Loading activity…</p> : null}
        {titlesQ.isError ? <p className="rounded-xl border border-line p-4 text-sm text-muted">Activity unavailable while title records cannot be loaded.</p> : null}
        {!titlesQ.isPending && !titlesQ.isError && recent.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
            {recent.map((title) => (
              <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <Link to="/title/$id" params={{ id: title.id }} className="font-medium hover:text-accent">{title.name}</Link>
                  <p className="text-xs text-muted">Updated {formatDate(title.updatedAt)}</p>
                </div>
                <StatusChip status={title.status} />
              </li>
            ))}
          </ul>
        ) : null}
        {!titlesQ.isPending && !titlesQ.isError && !recent.length ? <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No title updates yet.</p> : null}
      </section>

      <section id="statements" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted">Creator finance</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Statements</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          Creator earnings and downloadable statements appear only when verified creator-payable ledger and reconciliation data are connected. Title licensing values are not creator earnings.
        </p>
        <p className="mt-3 text-xs font-semibold text-muted">Statement feed: not connected / not verified</p>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Creator access is limited to your authorized records. QC, Legal and publishing approvals remain separate.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link>
      </footer>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p>
    </article>
  );
}

function InfoPanel({ title, description, action, href }: { title: string; description: string; action: string; href: string }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
      <a href={href} className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline">{action} →</a>
    </article>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "date unavailable"
    : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["DRAFT", "SUBMITTED", "UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

const SECTIONS = [
  ["Overview", "#overview"],
  ["My Titles", "#my-titles"],
  ["Add Title", "#add-title"],
  ["Assets & Review", "#assets-review"],
  ["Activity", "#activity"],
  ["Statements", "#statements"],
] as const;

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

function CreatorDashboard({
  actor,
}: {
  actor: { userId: string; organizationId?: string | null };
}) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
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
    <div className="mx-auto max-w-7xl space-y-7 px-1 pb-16">
      <header
        id="overview"
        className="relative overflow-hidden rounded-2xl border border-line bg-surface p-6 sm:p-8"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-gradient-to-l from-accent/10 to-transparent"
        />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
              Crayons Bridge · Creator Desk
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Your films. Your workspace.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
              Manage your own titles, metadata, secure assets and review progress. Rights and release
              decisions remain with the authorized Bridge reviewers.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/submit-film"
              className="inline-flex min-h-10 items-center rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg transition hover:opacity-90"
            >
              + Add title
            </Link>
            <Link
              to="/account"
              className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 py-2 text-sm font-semibold transition hover:border-accent"
            >
              Account
            </Link>
          </div>
        </div>
      </header>

      <nav
        aria-label="Creator workspace navigation"
        className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto border-y border-line bg-bg/95 px-1 py-2 backdrop-blur"
      >
        {SECTIONS.map(([label, href]) => (
          <a
            key={href}
            href={href}
            className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-muted transition hover:bg-surface hover:text-fg sm:text-sm"
          >
            {label}
          </a>
        ))}
      </nav>

      <section className="space-y-4" aria-label="Creator title overview">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl font-semibold">Overview</h2>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted">Live account data</span>
            <button
              type="button"
              onClick={() => void titlesQ.refetch()}
              disabled={titlesQ.isFetching}
              className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              {titlesQ.isFetching ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>
        {titlesQ.isPending ? (
          <p className="text-sm text-muted">Loading your title records…</p>
        ) : null}
        {titlesQ.isError ? (
          <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
            <p>Title records could not be loaded. Dashboard totals are hidden until the data source responds.</p>
            <button
              type="button"
              onClick={() => void titlesQ.refetch()}
              className="mt-3 font-semibold text-accent underline"
            >
              Retry
            </button>
          </div>
        ) : !titlesQ.isPending ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="My titles" value={titles.length} note="Records returned for your Creator account" />
            <Metric label="In progress" value={inProgress.length} note="Draft, submission, upload, preparation or review" />
            <Metric label="Licensing ready" value={licensingReady.length} note="Titles in the licensing-ready stage" />
            <Metric label="Live / licensed" value={live.length} note="Buyer-facing or licensed lifecycle records" />
          </div>
        ) : null}
      </section>

      <section id="my-titles" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">My Titles</h2>
            <p className="mt-1 text-sm text-muted">
              Only titles authorized for your account are shown.
            </p>
          </div>
          <a href="#add-title" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">
            Create a title →
          </a>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <TitleList submissionType="finished_film" empty="No finished films are available for this account yet. Start a Finished Film submission to add one." />
        </div>
      </section>

      <section id="add-title" className="scroll-mt-20 space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Start here</p>
          <h2 className="font-display text-2xl font-semibold">Add New Title</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-muted">
            Create a finished-film record. Submission does not approve QC, ownership, licensing or publication.
          </p>
        </div>
        <NewSubmissionPanel />
      </section>

      <section id="assets-review" className="scroll-mt-20 grid gap-4 md:grid-cols-2">
        <InfoPanel
          eyebrow="Metadata & credits"
          title="Title details"
          description="Open a title to review the metadata and credits fields enabled for your account."
          action="Open my titles"
          href="#my-titles"
        />
        <InfoPanel
          eyebrow="Rights & ownership"
          title="Evidence submission"
          description="Provide requested ownership evidence. Attestations do not replace signed chain-of-title documents or Legal verification."
          action="Review title records"
          href="#my-titles"
        />
        <InfoPanel
          eyebrow="My assets & uploads"
          title="Secure title storage"
          description="Upload status, verified file details and asset versions are shown inside each title's secure workspace."
          action="Open title assets"
          href="#my-titles"
        />
        <InfoPanel
          eyebrow="Review & delivery"
          title="Review progress"
          description="Track QC and rights feedback. Delivery appears only after the required Bridge authorization."
          action="View title status"
          href="#my-titles"
        />
      </section>

      <section id="activity" className="scroll-mt-20 space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Activity</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Recent Title Updates</h2>
        </div>
        {titlesQ.isPending ? (
          <p className="text-sm text-muted">Loading recent title updates…</p>
        ) : titlesQ.isError ? (
          <p className="rounded-xl border border-line p-4 text-sm text-muted">Updates unavailable while title records cannot be loaded.</p>
        ) : recent.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
            {recent.map((title) => (
              <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <Link to="/title/$id" params={{ id: title.id }} className="font-medium hover:text-accent">
                    {title.name}
                  </Link>
                  <p className="text-xs text-muted">Updated {formatDate(title.updatedAt)}</p>
                </div>
                <StatusChip status={title.status} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No title updates yet.</p>
        )}
      </section>

      <section id="statements" className="scroll-mt-20 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted">Creator finance</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Statements</h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
          Creator earnings and downloadable statements appear only when verified creator-payable ledger
          and reconciliation data are connected. Title licensing values are not creator earnings.
        </p>
        <p className="mt-4 inline-flex rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
          Statement feed: not connected / not verified
        </p>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Creator access is limited to your authorized records. QC, Legal and publishing approvals remain separate.</p>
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

function InfoPanel({
  eyebrow,
  title,
  description,
  action,
  href,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action: string;
  href: string;
}) {
  return (
    <article className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">{eyebrow}</p>
      <h2 className="mt-2 font-display text-xl font-semibold">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
      <a href={href} className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline">
        {action} →
      </a>
    </article>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "date unavailable"
    : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

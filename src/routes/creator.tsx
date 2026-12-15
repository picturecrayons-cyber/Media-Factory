import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { listTitles } from "@/lib/bridge/titles";
import { listMyCreatorStatements } from "@/lib/bridge/creator-statements";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["DRAFT", "UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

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
  const statementsQ = useQuery({
    queryKey: ["creator-statements", actor.userId],
    queryFn: () => listMyCreatorStatements(),
    staleTime: 30_000,
    retry: 1,
  });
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
  const licensingReady = titles.filter((title) => title.status === "LICENSING_READY").length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const recent = [...titles]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 4);

  return (
    <div className="mx-auto max-w-7xl space-y-7 pb-16">
      <header id="overview" className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator Desk</p>
            <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">Your films. One clear path to release.</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Submit a finished film, complete its title workspace, and follow Bridge review through to authorized delivery.
              Rights, QC and release decisions remain with the appropriate reviewers.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to="/submit-film" className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg transition hover:opacity-90">
                Submit a finished film
              </Link>
              <a href="#my-titles" className="inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 py-2.5 text-sm font-semibold transition hover:border-accent">
                View my titles
              </a>
              <Link to="/account" className="inline-flex min-h-11 items-center justify-center px-3 py-2.5 text-sm font-semibold text-muted hover:text-fg">
                Account settings
              </Link>
            </div>
          </div>
          <div className="rounded-xl border border-line bg-elevated p-4 lg:w-64">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">Release journey</p>
            <ol className="mt-3 space-y-2 text-sm">
              {["Submit film", "Complete assets & metadata", "QC and Legal review", "Authorized delivery"].map((step, index) => (
                <li key={step} className="flex items-center gap-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full border border-line-strong text-xs font-semibold tabular-nums">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs leading-relaxed text-muted">Each gate must pass independently. A submission is not a release approval.</p>
          </div>
        </div>
        <nav aria-label="Creator workspace sections" className="flex flex-wrap gap-2 border-t border-line px-5 py-3 sm:px-7">
          {[
            ["Overview", "#overview"],
            ["My Titles", "#my-titles"],
            ["Story & Concept", "#story-concept"],
            ["Activity", "#activity"],
            ["Statements", "#statements"],
          ].map(([label, href]) => (
            <a key={href} href={href} className="rounded-full px-3 py-2 text-xs font-medium text-muted transition hover:bg-elevated hover:text-fg">
              {label}
            </a>
          ))}
          <span className="ml-auto self-center text-xs text-muted">Bridge authorizes → Loop delivers</span>
        </nav>
      </header>

      <section aria-label="Title overview" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-semibold">Your catalogue at a glance</h2>
            <p className="mt-1 text-sm text-muted">Counts reflect the title records currently available to your account.</p>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span aria-live="polite">{titlesQ.isFetching && !titlesQ.isPending ? "Refreshing…" : "Account data"}</span>
            <button type="button" onClick={() => void titlesQ.refetch()} disabled={titlesQ.isFetching} className="font-semibold text-accent underline disabled:opacity-50">
              Refresh
            </button>
          </div>
        </div>
        {titlesQ.isPending ? <p role="status" className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">Loading your title records…</p> : null}
        {titlesQ.isError ? (
          <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
            <p>Your title records could not be loaded. Counts are hidden until Bridge responds.</p>
            <button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 font-semibold text-accent underline">Try again</button>
          </div>
        ) : null}
        {!titlesQ.isPending && !titlesQ.isError ? (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Metric label="My titles" value={titles.length} detail="Available to your account" />
            <Metric label="In progress" value={inProgress} detail="Draft, QC or rights review" />
            <Metric label="Licensing ready" value={licensingReady} detail="Bridge review status" />
            <Metric label="Live / licensed" value={live} detail="Recorded workflow status" />
          </div>
        ) : null}
      </section>

      <section id="my-titles" className="scroll-mt-24 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p>
            <h2 className="mt-1 font-display text-xl font-semibold">My Titles</h2>
            <p className="mt-1 text-sm text-muted">Open a title to manage its metadata, assets and review requests.</p>
          </div>
          <Link to="/submit-film" className="text-sm font-semibold text-accent hover:underline">+ Submit a film</Link>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          {titlesQ.isError ? (
            <p className="text-sm text-muted">Title gallery unavailable because account data could not be loaded.</p>
          ) : titlesQ.isPending ? (
            <p className="text-sm text-muted">Loading title gallery…</p>
          ) : (
            <TitleList records={titles} empty="No titles are available for this account yet. Submit your first finished film to begin." />
          )}
        </div>
      </section>

      <section id="story-concept" className="scroll-mt-24 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,.8fr)]">
        <div className="rounded-2xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Separate submission path</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Story & Concept</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Early-stage stories and concepts are handled separately from finished-film title records, QC masters and licensing assets.
          </p>
          <div className="mt-4"><MyStoryConcepts /></div>
        </div>
        <aside className="rounded-2xl border border-line bg-elevated p-5">
          <h3 className="font-semibold">What happens after submission?</h3>
          <ul className="mt-3 space-y-3 text-sm text-muted">
            <li><strong className="text-fg">Title workspace:</strong> complete credits, metadata and requested files.</li>
            <li><strong className="text-fg">QC review:</strong> technical checks are recorded independently.</li>
            <li><strong className="text-fg">Rights & Legal:</strong> submitted evidence is reviewed; declarations alone do not prove ownership.</li>
            <li><strong className="text-fg">Delivery:</strong> available only after all required authorization gates pass.</li>
          </ul>
        </aside>
      </section>

      <section id="activity" className="scroll-mt-24 space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Activity</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Recent title updates</h2>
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
        {!titlesQ.isPending && !titlesQ.isError && !recent.length ? (
          <div className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">
            <p>No title updates yet.</p>
            <Link to="/submit-film" className="mt-2 inline-flex font-semibold text-accent hover:underline">Submit your first film →</Link>
          </div>
        ) : null}
      </section>

      <section id="statements" className="scroll-mt-24 rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted">Creator finance</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Statements</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          These records show settlement allocations assigned to your Creator account. A title's licensing value or gross revenue is not your payable amount.
        </p>
        {statementsQ.isPending ? <p role="status" className="mt-4 text-sm text-muted">Loading your settlement statements…</p> : null}
        {statementsQ.isError ? (
          <div role="alert" className="mt-4 rounded-lg border border-line p-3 text-sm">
            <p>Your statement records could not be verified. No financial figures are displayed.</p>
            <button type="button" onClick={() => void statementsQ.refetch()} className="mt-2 font-semibold text-accent underline">Retry</button>
          </div>
        ) : null}
        {!statementsQ.isPending && !statementsQ.isError && !(statementsQ.data?.statements.length) ? (
          <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">
            No creator settlement allocations are recorded for your account yet. Statements will appear when Finance assigns a settlement to your account.
          </p>
        ) : null}
        {statementsQ.data?.statements.length ? (
          <div className="mt-4 space-y-3">
            {statementsQ.data.statements.map((statement) => (
              <article key={statement.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3">
                <div className="min-w-0">
                  <p className="font-medium">{statement.titleName}</p>
                  <p className="mt-1 text-xs text-muted">
                    {statement.status.replaceAll("_", " ")} · {statement.paidAt ? `Paid ${formatDate(statement.paidAt)}` : `Recorded ${formatDate(statement.createdAt)}`}
                  </p>
                  <p className={`mt-1 text-xs ${statement.ledgerRecorded ? "text-muted" : "text-accent"}`}>
                    {statement.ledgerRecorded ? "Ledger reconciliation recorded" : "Ledger reconciliation pending"}
                  </p>
                </div>
                <p className="font-display text-lg font-semibold tabular-nums">
                  {new Intl.NumberFormat("en-IN", { style: "currency", currency: statement.currency }).format(statement.amountPaise / 100)}
                </p>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Creator access is limited to authorized records. QC, Legal, licensing and publishing approvals remain separate.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link>
      </footer>
    </div>
  );
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </article>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "date unavailable"
    : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

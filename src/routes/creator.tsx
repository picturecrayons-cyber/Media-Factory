import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const ACTIVE = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const READY = new Set(["LICENSING_READY", "LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"]);

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator dashboard">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const active = titles.filter((title) => ACTIVE.has(title.status)).length;
  const ready = titles.filter((title) => READY.has(title.status)).length;

  return (
    <main className="mx-auto max-w-6xl space-y-7 px-1 pb-16">
      <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">Creator workspace</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold sm:text-3xl">Your films, in one place.</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
              Add a film, manage its information and files, and follow its review progress.
            </p>
          </div>
          <Link to="/account" className="rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-accent">
            Account
          </Link>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <a href="#add-film" className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg hover:opacity-90">
            + Add finished film
          </a>
          <a href="#story-ideas" className="rounded-full border border-line-strong px-5 py-2.5 text-sm font-semibold hover:border-accent">
            Submit story / concept
          </a>
        </div>
      </header>

      <section aria-label="Your title summary" className="grid gap-3 sm:grid-cols-3">
        <SummaryCard label="My films" value={titlesQ.isPending ? "—" : titlesQ.isError ? "—" : titles.length} />
        <SummaryCard label="In progress" value={titlesQ.isPending || titlesQ.isError ? "—" : active} />
        <SummaryCard label="Ready for licensing or beyond" value={titlesQ.isPending || titlesQ.isError ? "—" : ready} />
      </section>
      {titlesQ.isError ? (
        <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
          Could not load the title summary. Your title list remains separately protected.{" "}
          <button type="button" onClick={() => void titlesQ.refetch()} className="font-semibold text-accent underline">Retry</button>
        </div>
      ) : null}

      <section id="my-films" className="scroll-mt-4 space-y-3">
        <div>
          <h2 className="font-display text-xl font-semibold">My films</h2>
          <p className="mt-1 text-sm text-muted">Open a film to manage its details, files and review status.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <TitleList empty="No finished films yet. Use Add finished film to submit your first one." />
        </div>
      </section>

      <section id="add-film" className="scroll-mt-4 space-y-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Add a finished film</h2>
          <p className="mt-1 text-sm text-muted">Start with the film details. You can continue the title workflow as information and evidence become available.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <NewSubmissionPanel />
        </div>
      </section>

      <section id="story-ideas" className="scroll-mt-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <h2 className="font-display text-xl font-semibold">Story ideas and concepts</h2>
        <p className="mt-1 text-sm text-muted">Keep ideas separate from completed films.</p>
        <div className="mt-4"><MyStoryConcepts /></div>
      </section>

      <section className="rounded-2xl border border-line p-4 sm:p-5">
        <h2 className="font-display text-lg font-semibold">How it works</h2>
        <ol className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <li><strong>1. Submit</strong><p className="mt-1 text-muted">Add your film and basic information.</p></li>
          <li><strong>2. Complete</strong><p className="mt-1 text-muted">Provide requested files and ownership evidence.</p></li>
          <li><strong>3. Follow review</strong><p className="mt-1 text-muted">Check feedback and approved delivery status.</p></li>
        </ol>
        <p className="mt-4 text-xs text-muted">QC, Legal, rights and publication decisions are handled through separate Bridge approval workflows.</p>
      </section>
    </main>
  );
}

function SummaryCard({ label, value }: { label: string; value: number | string }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p>
    </article>
  );
}

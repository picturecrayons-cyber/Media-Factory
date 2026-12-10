import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const ACTIVE = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const READY = new Set(["LICENSING_READY", "LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"]);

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
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const active = titles.filter((title) => ACTIVE.has(title.status)).length;
  const ready = titles.filter((title) => READY.has(title.status)).length;

  return (
    <main className="mx-auto max-w-6xl space-y-5 px-1 pb-12">
      <section className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold">Your films</h2>
          <p className="mt-1 text-sm text-muted">Your submissions, files and review progress.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/submit-film" className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg hover:opacity-90">
            + Add a film
          </Link>
          <Link to="/account" className="rounded-full border border-line-strong px-4 py-2.5 text-sm font-semibold hover:border-accent">
            Account
          </Link>
        </div>
      </section>

      <section aria-label="Film summary" className="grid gap-3 sm:grid-cols-3">
        <SummaryCard label="My films" value={titlesQ.isPending || titlesQ.isError ? "—" : titles.length} />
        <SummaryCard label="In progress" value={titlesQ.isPending || titlesQ.isError ? "—" : active} />
        <SummaryCard label="Ready for buyers" value={titlesQ.isPending || titlesQ.isError ? "—" : ready} />
      </section>

      {titlesQ.isError ? (
        <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
          Could not load the film summary. <button type="button" onClick={() => void titlesQ.refetch()} className="font-semibold text-accent underline">Retry</button>
        </div>
      ) : null}

      <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="font-display text-lg font-semibold">My Films</h3>
          <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open all</Link>
        </div>
        <TitleList empty="No films yet. Add your first finished film to get started." />
      </section>

      <details className="group rounded-2xl border border-line bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold">
          <span>Story & Concept submissions</span>
          <span aria-hidden="true" className="text-muted transition group-open:rotate-180">⌄</span>
        </summary>
        <div className="border-t border-line p-4 sm:p-5">
          <MyStoryConcepts />
        </div>
      </details>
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

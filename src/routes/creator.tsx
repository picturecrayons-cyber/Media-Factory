import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const REVIEW_STATES = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const READY_STATES = new Set(["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const LIVE_STATES = new Set(["LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"]);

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

function CreatorDashboard({ actor }: { actor: { userId: string; displayName: string; organizationId?: string | null } }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const reviewCount = titles.filter((title) => REVIEW_STATES.has(title.status)).length;
  const readyCount = titles.filter((title) => READY_STATES.has(title.status)).length;
  const liveCount = titles.filter((title) => LIVE_STATES.has(title.status)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Creator Desk</p>
        <h2 className="font-display text-3xl font-semibold">Your films. Your rights. Your workspace.</h2>
        <p className="max-w-2xl text-sm text-muted">Manage your own submissions from first details and secure assets through review, rights clearance and authorized delivery.</p>
      </header>
      <WorkspaceNavigation mode="creator" active="overview" />
      <section aria-labelledby="creator-overview-heading" className="space-y-3">
        <div>
          <h3 id="creator-overview-heading" className="font-display text-xl font-semibold">Overview</h3>
          <p className="text-sm text-muted">Authenticated account scope · up to 200 returned records</p>
        </div>
        {titlesQ.isPending ? (
          <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your title records…</p>
        ) : titlesQ.isError ? (
          <div role="alert" className="rounded-xl border border-line p-4">
            <p className="text-sm">Your title records could not be loaded. No counts or status are assumed.</p>
            <button className="mt-2 text-sm font-semibold text-accent underline" onClick={() => void titlesQ.refetch()}>Retry</button>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label="My titles" value={titles.length} note="Records in your account scope" />
              <Metric label="In progress" value={reviewCount} note="Upload, preparation, QC or rights review" />
              <Metric label="Licensing ready" value={readyCount} note="Records in licensing-ready stages" />
              <Metric label="Live / licensed" value={liveCount} note="Buyer-facing or licensed lifecycle records" />
            </div>
            <section className="rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Recent title updates</h3>
                <Link to="/creator/$section" params={{ section: "my-titles" }} className="text-sm font-semibold text-accent hover:underline">Open My Titles →</Link>
              </div>
              {titles.length ? (
                <ul className="mt-3 divide-y divide-line">
                  {titles.slice(0, 5).map((title) => (
                    <li key={title.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <a href={`/title/${title.id}`} className="font-semibold hover:text-accent hover:underline">{title.name}</a>
                      <span className="text-xs text-muted">{title.status.replaceAll("_", " ")} · Updated {new Date(title.updatedAt).toLocaleDateString()}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-muted">No finished-film titles have been returned for this Creator account.</p>
              )}
            </section>
          </>
        )}
      </section>
      <section className="grid gap-3 sm:grid-cols-2">
        <ActionCard to="/submit-film" title="Add a finished film" detail="Create a finished-film title record and provide its metadata and assets." />
        <ActionCard to="/submit-concept" title="Story & Concept" detail="A separate paid curation workflow; it is not a finished-film title or Loop publication." />
      </section>
      <footer className="border-t border-line pt-4 text-xs text-muted">
        Creator access is limited to your own authorized records. Internal Legal notes, reviewer findings, QC approvals and publishing controls remain restricted. Bridge authorization is required before delivery to Crayons Loop.
      </footer>
    </div>
  );
}

function ActionCard({ to, title, detail }: { to: "/submit-film" | "/submit-concept"; title: string; detail: string }) {
  return <Link to={to} className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
    <h3 className="font-semibold">{title}</h3>
    <p className="mt-1 text-sm text-muted">{detail}</p>
    <span className="mt-3 inline-block text-sm font-semibold text-accent">Open →</span>
  </Link>;
}

function Metric({ label, value, note }: { label: string; value: number; note: string }) {
  return <article className="rounded-xl border border-line bg-surface p-4">
    <p className="text-xs text-muted">{label}</p>
    <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    <p className="mt-1 text-xs text-muted">{note}</p>
  </article>;
}

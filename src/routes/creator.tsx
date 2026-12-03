import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";
import { listCreatorOwnedTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const REVIEW_STATES = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const READY_STATES = new Set(["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const LIVE_STATES = new Set(["LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"]);

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator Workspace" workspace="creator">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({ actor }: { actor: { userId: string; displayName: string; organizationId?: string | null } }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-creator-owned-titles", actor.userId],
    queryFn: () => listCreatorOwnedTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const reviewCount = titles.filter((title) => REVIEW_STATES.has(title.status)).length;
  const readyCount = titles.filter((title) => READY_STATES.has(title.status)).length;
  const liveCount = titles.filter((title) => LIVE_STATES.has(title.status)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      <header className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="border-b border-line bg-elevated px-5 py-4 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Creator Desk</p>
          <h2 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">{actor.displayName}</h2>
          <p className="mt-1 text-sm text-muted">Creator workspace · Your films, rights and authorized deliveries</p>
        </div>
        <div className="px-5 py-4 sm:px-6">
          <h1 className="font-display text-xl font-semibold">Your films. Your rights. Your workspace.</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Manage your own submissions from first details and secure assets through review, rights clearance and authorized delivery.</p>
        </div>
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
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="My titles" value={titles.length} note="Records in your account scope" />
            <Metric label="In progress" value={reviewCount} note="Upload, preparation, QC or rights review" />
            <Metric label="Licensing ready" value={readyCount} note="Records in licensing-ready stages" />
            <Metric label="Live / licensed" value={liveCount} note="Buyer-facing or licensed lifecycle records" />
          </div>
        )}
      </section>

      <footer className="border-t border-line pt-4 text-xs text-muted">
        Creator access is limited to your own authorized records. Internal Legal notes, reviewer findings, QC approvals and publishing controls remain restricted. Bridge authorization is required before delivery to Crayons Loop.
      </footer>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </article>
  );
}

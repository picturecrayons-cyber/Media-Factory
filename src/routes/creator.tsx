import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const REVIEW_STATES = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const READY_STATES = new Set(["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);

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

function CreatorDashboard({ actor }: { actor: { userId: string; displayName: string; organizationId?: string | null } }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const reviewCount = titles.filter((title) => REVIEW_STATES.has(title.status)).length;
  const readyCount = titles.filter((title) => READY_STATES.has(title.status)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-8 pb-12">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Creator Desk</p>
        <h2 className="font-display text-3xl font-semibold">Welcome, {actor.displayName}</h2>
        <p className="max-w-2xl text-sm text-muted">
          One workspace for your finished-film submissions, story concepts and authorized delivery updates.
        </p>
      </header>

      <WorkspaceNavigation mode="creator" />

      <section id="creator-add-title" aria-labelledby="creator-actions" className="space-y-3">
        <div>
          <h3 id="creator-actions" className="font-display text-xl font-semibold">Start or continue</h3>
          <p className="text-sm text-muted">Choose the correct submission path. Story concepts are kept separate from finished films.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <ActionCard
            to="/submit-film"
            eyebrow="Finished film"
            title="Submit a finished film"
            detail="Create a film record, add metadata and provide assets for Bridge review."
            action="New film submission"
          />
          <ActionCard
            to="/submit-concept"
            eyebrow="Story & concept · Paid service"
            title="Submit a story or concept"
            detail="Submit a story, screenplay or concept for professional curation."
            action="₹1,499 + applicable GST · Submit concept"
          />
        </div>
      </section>

      <section id="creator-overview" aria-labelledby="creator-overview-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 id="creator-overview-heading" className="font-display text-xl font-semibold">Film overview</h3>
            <p className="text-sm text-muted">Counts are based only on records returned for your authenticated Creator account.</p>
          </div>
          <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open My Titles →</Link>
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
            <div className="grid gap-3 sm:grid-cols-3">
              <Metric label="My titles" value={titles.length} note="Records in your account scope" />
              <Metric label="In review" value={reviewCount} note="Upload, preparation, QC or rights review" />
              <Metric label="Licensing / delivery stage" value={readyCount} note="Only records in the listed workflow stages" />
            </div>
            {titles.length === 0 ? (
              <div className="rounded-xl border border-line bg-surface p-5">
                <p className="font-semibold">No finished-film titles yet</p>
                <p className="mt-1 text-sm text-muted">When you submit a film and it is associated with your Creator account, it will appear here.</p>
                <Link to="/submit-film" className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline">Create your first film record →</Link>
              </div>
            ) : (
              <div className="rounded-xl border border-line p-4">
                <p className="text-sm text-muted">Your {titles.length} title record{titles.length === 1 ? "" : "s"} {titles.length === 1 ? "is" : "are"} available in My Titles.</p>
                <Link to="/workspace" className="mt-2 inline-flex text-sm font-semibold text-accent hover:underline">Review title records →</Link>
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="creator-workflow" className="space-y-3">
        <div>
          <h3 id="creator-workflow" className="font-display text-xl font-semibold">Your film workflow</h3>
          <p className="text-sm text-muted">Open the relevant workspace for the next step. Uploading does not approve rights or authorize publication.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Shortcut to="/workspace" number="01" title="My Titles" detail="Open your account-scoped film records" />
          <Shortcut to="/workspace" number="02" title="Metadata & assets" detail="Manage fields and files where enabled" />
          <Shortcut to="/deliveries" number="03" title="Review updates" detail="Follow available QC and rights feedback" />
          <Shortcut to="/deliveries" number="04" title="Delivery status" detail="View authorized delivery records" />
        </div>
      </section>

      <section id="creator-concepts" aria-labelledby="creator-concepts-heading" className="space-y-3">
        <div>
          <h3 id="creator-concepts-heading" className="font-display text-xl font-semibold">Story & concept submissions</h3>
          <p className="text-sm text-muted">This is a separate paid curation service, not a finished-film title or a Loop publication.</p>
        </div>
        <MyStoryConcepts />
      </section>

      <section id="creator-business" aria-labelledby="creator-business-heading" className="rounded-xl border border-line p-4">
        <h3 id="creator-business-heading" className="font-display text-lg font-semibold">Business & earnings visibility</h3>
        <p className="mt-1 text-sm text-muted">
          Buyer interest, investor interest, licensing statements and creator earnings will appear here only when verified, account-scoped backend feeds and reconciled payable records are available.
        </p>
        <p className="mt-2 text-xs font-semibold uppercase tracking-wider text-muted">No verified business or earnings feed connected</p>
      </section>

      <footer className="border-t border-line pt-4 text-xs text-muted">
        Your Creator Desk shows only records authorized for your account. Legal evidence, internal reviewer notes, QC approvals and publishing controls remain restricted to authorized Bridge staff. Bridge authorization is required before delivery to Crayons Loop.
      </footer>
    </div>
  );
}

function ActionCard({ to, eyebrow, title, detail, action }: {
  to: "/submit-film" | "/submit-concept";
  eyebrow: string;
  title: string;
  detail: string;
  action: string;
}) {
  return (
    <Link to={to} className="group rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
      <p className="text-xs font-semibold uppercase tracking-wider text-accent">{eyebrow}</p>
      <h4 className="mt-2 text-xl font-semibold">{title}</h4>
      <p className="mt-2 text-sm text-muted">{detail}</p>
      <p className="mt-4 text-sm font-semibold text-accent group-hover:underline">{action} →</p>
    </Link>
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

function Shortcut({ to, number, title, detail }: {
  to: "/workspace" | "/deliveries";
  number: string;
  title: string;
  detail: string;
}) {
  return (
    <Link to={to} className="rounded-xl border border-line p-4 transition hover:border-accent">
      <p className="text-xs font-semibold text-accent">{number}</p>
      <p className="mt-2 font-semibold">{title}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </Link>
  );
}

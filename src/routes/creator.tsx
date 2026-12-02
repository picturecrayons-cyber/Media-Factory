import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const REVIEW_STATES = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const COMMERCIAL_STATES = new Set(["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);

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
  const commercialCount = titles.filter((title) => COMMERCIAL_STATES.has(title.status)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Creator Desk</p>
        <h2 className="font-display text-3xl font-semibold">Welcome back, {actor.displayName}</h2>
        <p className="text-sm text-muted">Your workspace is ready. Start a submission or continue your existing work.</p>
      </header>

      <section aria-labelledby="start-title" className="space-y-3">
        <h3 id="start-title" className="font-display text-xl font-semibold">What would you like to do?</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <Link to="/submit-film" className="rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finished Film</p>
            <h4 className="mt-2 text-xl font-semibold">Submit a Finished Film</h4>
            <p className="mt-2 text-sm text-muted">Submit your completed film, metadata and assets for Bridge review.</p>
            <p className="mt-4 text-sm font-semibold text-accent">New Finished Film →</p>
          </Link>
          <Link to="/submit-concept" className="rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Paid service</p>
            <h4 className="mt-2 text-xl font-semibold">Submit a Story / Concept</h4>
            <p className="mt-2 text-sm text-muted">Submit a story, screenplay or concept for professional curation.</p>
            <p className="mt-4 text-sm font-semibold text-accent">₹1,499 + applicable GST · Submit Concept →</p>
            <p className="mt-2 text-xs text-muted">Submission acceptance requires server-verified payment.</p>
          </Link>
        </div>
      </section>

      <section aria-label="Workspace status" className="grid gap-3 sm:grid-cols-3">
        <Metric label="My Titles" value={titlesQ.isError ? "—" : titlesQ.isPending ? "…" : String(titles.length)} note="Your account-owned records" />
        <Metric label="Review Status" value={titlesQ.isError ? "—" : titlesQ.isPending ? "…" : String(reviewCount)} note="Upload, QC or rights review" />
        <Metric label="Commercial pipeline" value={titlesQ.isError ? "—" : titlesQ.isPending ? "…" : String(commercialCount)} note="Licensing-ready or later stages" />
      </section>
      {titlesQ.isError ? <p role="alert" className="text-sm text-accent">Your title status could not be loaded. Counts are not assumed. <button className="underline" onClick={() => void titlesQ.refetch()}>Retry</button></p> : null}

      <section aria-labelledby="workspace-title" className="space-y-3">
        <h3 id="workspace-title" className="font-display text-xl font-semibold">Your workspace</h3>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Shortcut to="/workspace" title="My Titles" detail="Your submitted films" />
          <Shortcut to="/deliveries" title="Review Status" detail="Review and delivery progress" />
          <Shortcut to="/workspace" title="My Assets" detail="Title-scoped files and uploads" />
          <Shortcut to="/deliveries" title="Deliveries" detail="Authorized handovers" />
        </div>
      </section>

      <section aria-labelledby="business-title" className="space-y-3">
        <div>
          <h3 id="business-title" className="font-display text-xl font-semibold">Business & Earnings</h3>
          <p className="text-sm text-muted">Only account-authorized, verified commercial records are displayed.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <BusinessStatus title="Buyer Interest" detail="Buyer enquiry feed not connected" />
          <BusinessStatus title="Investor Interest" detail="Investor interest feed not connected" />
          <BusinessStatus title="Licensing" detail="Verified license-deal feed not connected" />
          <BusinessStatus title="My Earnings" detail="Verified payable ledger not connected" />
        </div>
        <div className="rounded-xl border border-line p-4">
          <p className="font-semibold">Payout Setup</p>
          <p className="mt-1 text-sm text-muted">Beneficiary onboarding and payout history will appear only after verified payable reconciliation and an authorized payout integration are available.</p>
          <p className="mt-2 text-xs font-semibold text-muted">NOT CONNECTED · No payout action is available</p>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="font-display text-lg font-semibold">My Story / Concept submissions</h3>
        <MyStoryConcepts />
      </section>

      <footer className="border-t border-line pt-4 text-xs text-muted">
        Your Creator Desk is scoped to your authenticated account. Rights evidence, internal review notes and approval controls remain restricted to authorized Bridge staff.
      </footer>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <article className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted">{note}</p></article>;
}
function Shortcut({ to, title, detail }: { to: "/workspace" | "/deliveries"; title: string; detail: string }) {
  return <Link to={to} className="rounded-xl border border-line p-4 transition hover:border-accent"><p className="font-semibold">{title}</p><p className="mt-1 text-xs text-muted">{detail}</p></Link>;
}
function BusinessStatus({ title, detail }: { title: string; detail: string }) {
  return <article className="rounded-xl border border-line p-4"><p className="font-semibold">{title}</p><p className="mt-2 text-xs text-muted">{detail}</p><p className="mt-3 text-[10px] font-semibold uppercase tracking-wider text-muted">NOT CONNECTED</p></article>;
}

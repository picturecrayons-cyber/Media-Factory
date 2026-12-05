import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { TitleAssetGallery } from "@/components/bridge/title-asset-gallery";
import { ProductsServicesCatalogue } from "@/components/bridge/products-services-catalogue";
import { ServiceCentre } from "@/components/bridge/service-centre";
import { CreatorDocumentVault } from "@/components/bridge/creator-document-vault";
import { CreatorOwnershipLegalSubmission } from "@/components/bridge/creator-ownership-legal-submission";
import { listTitles } from "@/lib/bridge/titles";
import { listMyOwnerSubmissionStatuses } from "@/lib/bridge/owner-submission-intake";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

const SECTIONS = [
  ["Overview", "#overview"],
  ["My Titles", "#my-titles"],
  ["Add New Title", "#add-title"],
  ["Metadata & Credits", "#metadata"],
  ["Rights & Ownership", "#rights"],
  ["Ownership & Legal Submission", "#ownership-legal-submission"],
  ["My Assets", "#assets"],
  ["Review & Corrections", "#review"],
  ["Delivery Status", "#delivery"],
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
              Your films. Your rights. Your workspace.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
              Manage your own submissions from first details and secure assets through review,
              rights clearance and authorized delivery.
            </p>
          </div>
          <Link
            to="/account"
            className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 py-2 text-sm font-semibold transition hover:border-accent"
          >
            Account & access <span aria-hidden="true" className="ml-2">↗</span>
          </Link>
        </div>
        <div className="relative mt-7 grid gap-2 sm:grid-cols-4">
          {[
            ["01", "Submit", "Create your title record"],
            ["02", "Prepare", "Add metadata and assets"],
            ["03", "Review", "Track QC and rights feedback"],
            ["04", "Deliver", "Follow authorized delivery"],
          ].map(([number, label, description]) => (
            <div key={number} className="rounded-xl border border-line bg-bg/70 p-3">
              <p className="text-[11px] font-semibold tracking-widest text-accent">{number}</p>
              <p className="mt-1 text-sm font-semibold">{label}</p>
              <p className="mt-1 text-xs text-muted">{description}</p>
            </div>
          ))}
        </div>
      </header>

      <nav aria-label="Creator workspace navigation" className="flex flex-wrap gap-2 border-b border-line pb-3">
        <a href="#creator-start" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">Start / Continue</a>
        <a href="#my-titles" className="rounded-full border border-line px-4 py-2 text-sm font-medium">My Films</a>
        <a href="#creator-progress" className="rounded-full border border-line px-4 py-2 text-sm font-medium">Submission Status</a>
        <a href="#creator-support" className="rounded-full border border-line px-4 py-2 text-sm font-medium">Get Support</a>
      </nav>

      <section id="creator-start" className="scroll-mt-20 space-y-4">
        <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">One guided workflow</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Submit or continue a film</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
            Add the film once. Bridge keeps the title, verified media, ownership evidence and review status together.
            You can save a draft and return later. Nothing is legally approved or published automatically.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-line p-3"><p className="text-xs text-muted">1 · Film details</p><p className="mt-1 text-sm font-semibold">Create your title</p></div>
            <div className="rounded-xl border border-line p-3"><p className="text-xs text-muted">2 · Files & evidence</p><p className="mt-1 text-sm font-semibold">Upload once</p></div>
            <div className="rounded-xl border border-line p-3"><p className="text-xs text-muted">3 · Bridge review</p><p className="mt-1 text-sm font-semibold">Track next steps</p></div>
          </div>
          <div className="mt-5"><NewSubmissionPanel /></div>
        </div>
      </section>

      <section id="my-titles" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p><h2 className="mt-1 font-display text-2xl font-semibold">My Films</h2><p className="mt-1 text-sm text-muted">Only your own authorized title records are shown.</p></div>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <TitleList cacheScope={actor.userId} empty="No films yet. Start your first submission above." />
        </div>
      </section>

      <section id="creator-progress" className="scroll-mt-20 space-y-4">
        <div><h2 className="font-display text-2xl font-semibold">Submission Status</h2><p className="mt-1 text-sm text-muted">See what Bridge has received and what needs your attention.</p></div>
        <OwnerSubmissionStatus userId={actor.userId} />
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h3 className="font-semibold">Files & artwork</h3>
          <p className="mt-1 text-sm text-muted">Your verified media and artwork stay linked to each title. Open a film to manage its uploads.</p>
          <TitleAssetGallery userId={actor.userId} scopeLabel="Creator" />
        </section>
        <CreatorDocumentVault userId={actor.userId} />
        <section id="ownership-legal-submission" className="scroll-mt-20"><CreatorOwnershipLegalSubmission /></section>
      </section>

      <section id="creator-support" className="scroll-mt-20 space-y-4">
        <h2 className="font-display text-2xl font-semibold">Services & support</h2>
        <ProductsServicesCatalogue audience="Creator" />
        <ServiceCentre audience="Creator" userId={actor.userId} />
        <section id="creator-concepts" className="rounded-2xl border border-line bg-surface p-5">
          <h3 className="font-semibold">Story & Concept submissions</h3>
          <p className="mt-1 text-sm text-muted">Story ideas are reviewed separately and do not create a finished-film record.</p>
          <MyStoryConcepts userId={actor.userId} />
        </section>
      </section>

      <section id="metadata" className="scroll-mt-20 grid gap-4 md:grid-cols-2">
        <InfoPanel
          eyebrow="Title workspace"
          title="Metadata & Credits"
          description="Open one of your title records to review and update the metadata and credits fields currently enabled for your account."
          action="Open My Titles"
          href="#my-titles"
        />
        <InfoPanel
          id="rights"
          eyebrow="Ownership evidence"
          title="Rights & Ownership"
          description="Provide ownership and authorization information where requested. Attestations do not replace signed chain-of-title documents or Legal verification."
          action="Review title records"
          href="#my-titles"
        />
      </section>

      <section id="assets" className="scroll-mt-20 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Secure media</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">My Assets & Uploads</h2>
          </div>
          <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">Title-scoped access</span>
        </div>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
          Uploads, verified file details, processing progress and asset versions remain inside each title's
          secure workspace. This dashboard does not invent file sizes, resolutions, upload percentages or
          completion states when no verified asset feed is available.
        </p>
        <a href="#my-titles" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline">
          Open a title's asset workspace →
        </a>
      </section>

      <section id="review" className="scroll-mt-20 grid gap-4 md:grid-cols-2">
        <InfoPanel
          eyebrow="QC & feedback"
          title="Review & Corrections"
          description="Track the title's current review stage and open its record for available feedback. Creator accounts cannot approve QC or Legal decisions."
          action="View title status"
          href="#my-titles"
        />
        <InfoPanel
          id="delivery"
          eyebrow="Release control"
          title="Delivery Status"
          description="Delivery is visible only after the required Bridge authorization. Submission or upload alone does not publish a title to Loop or buyers."
          action="View authorized title records"
          href="#my-titles"
        />
      </section>

      <section id="updates" className="scroll-mt-20 space-y-3">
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
          Creator earnings, commissions, adjustments and downloadable statements are shown only when
          verified creator-payable ledger and reconciliation data are available. Title licensing values
          are not treated as creator earnings.
        </p>
        <p className="mt-4 inline-flex rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
          NOT VERIFIED · No statement feed connected
        </p>
      </section>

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

function InfoPanel({
  id,
  eyebrow,
  title,
  description,
  action,
  href,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  description: string;
  action: string;
  href: string;
}) {
  return (
    <article id={id} className="scroll-mt-20 rounded-2xl border border-line bg-surface p-5 sm:p-6">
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


function OwnerSubmissionStatus({ userId }: { userId: string }) {
  const statusQ = useQuery({
    queryKey: ["my-owner-submission-status", "creator", userId],
    queryFn: () => listMyOwnerSubmissionStatuses(),
    retry: false,
  });
  const rows = statusQ.data?.submissions ?? [];
  return (
    <section aria-labelledby="owner-submission-status-title" className="rounded-2xl border border-line bg-surface p-5">
      <h2 id="owner-submission-status-title" className="font-display text-xl font-semibold">Bridge Admin Submission Status</h2>
      <p className="mt-1 text-sm text-muted">Only your own Creator submissions are shown here. Admin decisions and internal notes are not exposed.</p>
      {statusQ.isPending ? <p className="mt-3 text-sm text-muted">Loading your submission status…</p> : null}
      {statusQ.isError ? (
        <div role="alert" className="mt-3 text-sm text-muted">
          <p>Your submission status is not available right now.</p>
          <button type="button" onClick={() => void statusQ.refetch()} className="mt-2 font-semibold text-accent underline">Retry</button>
        </div>
      ) : null}
      {statusQ.isSuccess && rows.length === 0 ? <p className="mt-3 text-sm text-muted">No owner submissions yet.</p> : null}
      {statusQ.isSuccess && rows.length > 0 ? (
        <ul className="mt-3 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.title_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="font-medium">{row.title_name}</span>
              <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{row.submission_status.replaceAll("_", " ")}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

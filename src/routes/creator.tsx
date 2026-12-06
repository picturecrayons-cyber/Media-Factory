import { useState } from "react";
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
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";
import { listTitles } from "@/lib/bridge/titles";
import { listMyOwnerSubmissionStatuses } from "@/lib/bridge/owner-submission-intake";

export const Route = createFileRoute("/creator")({ component: Creator });

const creatorTabs = [
  { id: "home", label: "Overview" },
  { id: "titles", label: "My Films" },
  { id: "assets", label: "Documents" },
  { id: "services", label: "Services & Support" },
] as const;
type CreatorTab = (typeof creatorTabs)[number]["id"];

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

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
  actor: { userId: string; organizationId?: string | null; displayName?: string };
}) {
  const [activeTab, setActiveTab] = useState<CreatorTab>("services");
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const recent = [...titles]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 5);

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-1 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Crayons Bridge · Creator Desk</p>
          <h1 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">Your films, in one place.</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Submit titles, manage secure files and follow review and authorized delivery.
          </p>
        </div>
        <Link to="/account" className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-accent">
          Account & access <span aria-hidden="true" className="ml-2">↗</span>
        </Link>
      </header>

      <nav aria-label="Creator workspace sections" className="flex gap-2 overflow-x-auto border-b border-line pb-3">
        {creatorTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${activeTab === tab.id ? "bg-accent text-bg" : "border border-line hover:border-accent"}`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === "home" ? (
        <section className="space-y-4">
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Creator overview</p>
                <h2 className="mt-1 font-display text-2xl font-semibold">Welcome to your Creator Desk</h2>
                <p className="mt-1 text-sm text-muted">Continue a film or start a new submission.</p>
              </div>
              <button type="button" onClick={() => setActiveTab("titles")} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">
                + Add a film
              </button>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <SummaryCard label="My titles" value={titlesQ.isPending ? "—" : String(titles.length)} note="Your authorized title records" />
              <SummaryCard label="In progress" value={titlesQ.isPending ? "—" : String(inProgress)} note="Preparation and review stages" />
              <SummaryCard label="Authorized / live" value={titlesQ.isPending ? "—" : String(live)} note="Only confirmed title states" />
            </div>
          </div>
          <section className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">What would you like to do?</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <QuickAction title="My Films" description="Add a finished film or continue a saved submission." onClick={() => setActiveTab("titles")} />
              <QuickAction title="Documents" description="Upload agreements and ownership evidence securely." onClick={() => setActiveTab("assets")} />
              <QuickAction title="Services & Support" description="Explore production, post-production and film support." onClick={() => setActiveTab("services")} />
            </div>
          </section>
          <OwnerSubmissionStatus userId={actor.userId} />
          <div className="rounded-2xl border border-line bg-surface p-4">
            <p className="font-semibold">Updates & deliveries</p>
            <p className="mt-1 text-sm text-muted">Follow delivery updates only after the required Bridge approvals.</p>
            <Link to="/deliveries" className="mt-2 inline-flex text-sm font-semibold text-accent hover:underline">Open updates →</Link>
          </div>
        </section>
      ) : null}

      {activeTab === "titles" ? (
        <section className="space-y-4">
          <SectionHeading title="My Titles" description="Finished films and story concepts are kept in their separate workflows." />
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">Submit or continue a film</h3>
            <p className="mt-1 text-sm text-muted">Save a draft and return later. Submission does not approve rights or publish a title.</p>
            <div className="mt-4"><NewSubmissionPanel /></div>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <h3 className="font-semibold">Finished films</h3>
            <p className="mt-1 text-sm text-muted">Only your own authorized title records are shown.</p>
            <div className="mt-3"><TitleList cacheScope={actor.userId} empty="No films yet. Start your first submission above." /></div>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">Story & Concept submissions</h3>
            <p className="mt-1 text-sm text-muted">Story ideas are reviewed separately and do not create finished-film records.</p>
            <MyStoryConcepts userId={actor.userId} />
          </div>
        </section>
      ) : null}

      {activeTab === "assets" ? (
        <section className="space-y-4">
          <SectionHeading title="Assets & Documents" description="Secure media, private agreements and ownership evidence for your authorized titles." />
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">My Assets & Uploads</h3>
            <p className="mt-1 text-sm text-muted">Open a title to manage its uploads, verified file details and asset versions.</p>
            <div className="mt-3"><TitleAssetGallery userId={actor.userId} scopeLabel="Creator" /></div>
          </div>
          <CreatorDocumentVault userId={actor.userId} />
          <CreatorOwnershipLegalSubmission />
        </section>
      ) : null}

      {activeTab === "review" ? (
        <section className="space-y-4">
          <SectionHeading title="Review Status" description="Follow Bridge intake, QC and rights-review progress. Internal admin notes and approval controls are not exposed." />
          <OwnerSubmissionStatus userId={actor.userId} />
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">Review & Corrections</h3>
            <p className="mt-1 text-sm text-muted">Open a title to view available feedback. Creator accounts cannot approve QC or Legal decisions.</p>
            <button type="button" onClick={() => setActiveTab("titles")} className="mt-3 text-sm font-semibold text-accent hover:underline">Open My Titles →</button>
          </div>
        </section>
      ) : null}

      {activeTab === "deliveries" ? (
        <section className="space-y-4">
          <SectionHeading title="Deliveries & Updates" description="Delivery is visible only after the required Bridge authorization." />
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">Authorized deliveries</h3>
            <p className="mt-1 text-sm text-muted">Submission or upload alone does not publish a title to Loop or buyers.</p>
            <Link to="/deliveries" className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline">Open Updates & Deliveries →</Link>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">Recent title updates</h3>
            {titlesQ.isPending ? <p className="mt-2 text-sm text-muted">Loading recent updates…</p> : null}
            {titlesQ.isError ? <p className="mt-2 text-sm text-muted">Updates are unavailable while title records cannot be loaded.</p> : null}
            {!titlesQ.isPending && !titlesQ.isError && recent.length === 0 ? <p className="mt-2 text-sm text-muted">No title updates yet.</p> : null}
            {recent.length > 0 ? (
              <ul className="mt-3 divide-y divide-line">
                {recent.map((title) => (
                  <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <Link to="/title/$id" params={{ id: title.id }} className="font-medium hover:text-accent">{title.name}</Link>
                      <p className="text-xs text-muted">Updated {formatDate(title.updatedAt)}</p>
                    </div>
                    <StatusChip status={title.status} />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">Creator statements</h3>
            <p className="mt-1 text-sm text-muted">Earnings and downloadable statements appear only when verified creator-payable ledger and reconciliation data are available. Licensing values are not treated as creator earnings.</p>
            <p className="mt-3 inline-flex rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">Not verified · No statement feed connected</p>
          </div>
        </section>
      ) : null}

      {activeTab === "services" ? (
        <section className="space-y-4">
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Creator services</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">How can we help your film?</h2>
            <p className="mt-2 max-w-2xl text-sm text-muted">Choose one clear next step. Your films, documents and review records stay in their own workspaces.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {STORY_CONCEPT_ENABLED ? (
                <QuickAction title="Submit a Story / Concept" description="One-time fee ₹1,499 + 18% GST (₹1,768.82 total). Payment is required before review." onClick={() => setActiveTab("titles")} />
              ) : null}
              <QuickAction title="Submit a Finished Film" description="Create a film record, then add verified media and rights documents." onClick={() => setActiveTab("titles")} />
              <QuickAction title="Secure Documents" description="Upload signed agreements and ownership evidence privately." onClick={() => setActiveTab("assets")} />
              <a href="#creator-service-centre" className="rounded-xl border border-line p-4 text-left transition hover:border-accent">
                <span className="font-semibold">Request Film Services</span>
                <p className="mt-1 text-xs leading-relaxed text-muted">Ask for production, editing, QC, subtitles, finishing or archive support.</p>
              </a>
            </div>
            <p className="mt-4 text-xs text-muted">Requests are reviewed first. They do not automatically create contracts, rights approvals, distribution deals or publication.</p>
          </div>
          <details className="rounded-2xl border border-line bg-surface p-4" id="creator-service-catalogue">
            <summary className="cursor-pointer font-semibold">Browse the full products and services catalogue</summary>
            <div className="mt-4"><ProductsServicesCatalogue audience="Creator" /></div>
          </details>
          <details className="rounded-2xl border border-line bg-surface p-4" id="creator-service-centre">
            <summary className="cursor-pointer font-semibold">Open Service Centre and manage requests</summary>
            <div className="mt-4"><ServiceCentre audience="Creator" userId={actor.userId} /></div>
          </details>
        </section>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-muted">
        <p>Creator access is limited to your own authorized records. QC, Legal and publishing approvals remain separate.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link>
      </footer>
    </div>
  );
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return <div><h2 className="font-display text-2xl font-semibold">{title}</h2><p className="mt-1 text-sm text-muted">{description}</p></div>;
}

function SummaryCard({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="rounded-xl border border-line bg-bg/60 p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted">{note}</p></div>;
}

function QuickAction({ title, description, onClick }: { title: string; description: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="rounded-xl border border-line p-4 text-left transition hover:border-accent"><span className="font-semibold">{title}</span><p className="mt-1 text-xs leading-relaxed text-muted">{description}</p></button>;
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
      <h3 id="owner-submission-status-title" className="font-semibold">Bridge submission status</h3>
      <p className="mt-1 text-sm text-muted">Only your own Creator submissions are shown. Admin decisions and internal notes remain private.</p>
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

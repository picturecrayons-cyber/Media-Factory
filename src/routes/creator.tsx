import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { ServiceCentre } from "@/components/bridge/service-centre";
import { listTitles } from "@/lib/bridge/titles";
import { OwnerDistributionInterestDesk } from "@/components/bridge/distribution-interest-desk";
import { TitleFinanceWorkspace } from "@/components/bridge/title-finance-workspace";
import { CreatorDocumentVault } from "@/components/bridge/creator-document-vault";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

const NAV = [
  ["overview", "Overview"],
  ["add", "Add Film"],
  ["documents", "Documents"],
  ["distribution", "Distribution"],
  ["services", "Services"],
  ["finance", "Finance"],
] as const;

type Section = (typeof NAV)[number][0];

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator workspace" compact>
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({ actor }: { actor: { userId: string; organizationId?: string | null; accountType: string; internalRole: string | null } }) {
  const [section, setSection] = useState<Section>("overview");
  const [submissionPath, setSubmissionPath] = useState<"finished_film" | "story_concept">("finished_film");
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const latest = [...titles].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];

  return (
    <div className="mx-auto grid max-w-7xl gap-4 px-1 pb-8 lg:grid-cols-[170px_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-24 lg:self-start">
        <nav aria-label="Creator workspace" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1 lg:sticky lg:top-24 lg:block lg:self-start lg:space-y-1">
          <button type="button" onClick={() => setSection("overview")} aria-current={section === "overview" ? "page" : undefined} className={`shrink-0 rounded-lg px-3 py-2 text-left text-sm lg:block lg:w-full ${section === "overview" ? "bg-accent text-bg font-semibold" : "text-muted hover:bg-bg hover:text-fg"}`}>Overview</button>
          <Link to="/workspace" className="block shrink-0 rounded-lg px-3 py-2 text-sm text-muted hover:bg-bg hover:text-fg lg:w-full">My Titles</Link>
          <Link to="/deliveries" className="block shrink-0 rounded-lg px-3 py-2 text-sm text-muted hover:bg-bg hover:text-fg lg:w-full">Updates &amp; Deliveries</Link>
          <div className="hidden border-t border-line pt-2 lg:block" />
          {NAV.filter(([key]) => key !== "overview").map(([key, label]) => (
            <button key={key} type="button" onClick={() => setSection(key)} aria-current={section === key ? "page" : undefined} className={`shrink-0 rounded-lg px-3 py-2 text-left text-sm transition-colors lg:block lg:w-full ${section === key ? "bg-accent text-bg font-semibold" : "text-muted hover:bg-bg hover:text-fg"}`}>
              {label}
            </button>
          ))}
          <div className="hidden border-t border-line pt-2 lg:block" />
          <Link to="/account" className="block shrink-0 rounded-lg px-3 py-2 text-sm text-muted hover:bg-bg hover:text-fg lg:w-full">Account</Link>
        </nav>
      </aside>

      <main className="min-w-0 space-y-4">
        {section === "overview" ? (
          <>
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight">Overview</h1>
                <p className="mt-1 text-sm text-muted">Your films and activity</p>
              </div>
              <button type="button" onClick={() => { setSubmissionPath("finished_film"); setSection("add"); }} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">+ Add film</button>
            </header>
            {titlesQ.isPending ? <p className="text-sm text-muted">Loading films…</p> : null}
            {titlesQ.isError ? (
              <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
                <p>Films could not be loaded.</p>
                <button type="button" onClick={() => void titlesQ.refetch()} className="mt-2 font-semibold text-accent underline">Retry</button>
              </div>
            ) : null}
            {titlesQ.isSuccess ? (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <Metric label="Films" value={titles.length} />
                  <Metric label="In progress" value={inProgress} />
                  <Metric label="Live" value={live} />
                </div>
                {latest ? (
                  <section className="rounded-xl border border-accent/40 bg-surface p-4" aria-live="polite">
                    <p className="text-xs font-semibold uppercase tracking-wide text-accent">Your next step</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-sm font-semibold">{latest.name}</h2>
                        <p className="mt-1 text-sm text-muted">{creatorNextStep(latest.status)}</p>
                      </div>
                      <Link to="/title/$id" params={{ id: latest.id }} className="shrink-0 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-bg">Continue →</Link>
                    </div>
                  </section>
                ) : (
                  <section className="rounded-xl border border-line bg-surface p-4">
                    <p className="text-sm font-semibold">Start with one simple step</p>
                    <p className="mt-1 text-sm text-muted">Create a finished-film record or submit a story concept. You can add the remaining details later.</p>
                    <button type="button" onClick={() => { setSubmissionPath("finished_film"); setSection("add"); }} className="mt-3 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-bg">Start a project →</button>
                  </section>
                )}
                <section className="rounded-xl border border-line bg-surface">
                  <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <h2 className="text-sm font-semibold">Recent film</h2>
                    <Link to="/workspace" className="text-xs font-medium text-accent">All titles →</Link>
                  </div>
                  {latest ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{latest.name}</p>
                        <div className="mt-2"><StatusChip status={latest.status} /></div>
                      </div>
                      <Link to="/title/$id" params={{ id: latest.id }} className="text-sm font-semibold text-accent">Open →</Link>
                    </div>
                  ) : <p className="p-4 text-sm text-muted">No films yet.</p>}
                </section>
                <section className="space-y-3">
                  <div>
                    <h2 className="text-base font-semibold">Start a submission</h2>
                    <p className="mt-1 text-sm text-muted">Choose the path that matches your project stage.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button type="button" onClick={() => { setSubmissionPath("finished_film"); setSection("add"); }} className="group rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent hover:shadow-sm">
                      <span className="flex items-center justify-between gap-2 text-sm font-semibold">Finished Film <span className="text-accent">→</span></span>
                      <span className="mt-2 block text-sm text-muted">For completed films and series ready for QC, rights review, licensing and distribution.</span>
                      <span className="mt-3 inline-flex rounded-full bg-bg px-2.5 py-1 text-xs font-medium text-muted">Completed project</span>
                    </button>
                    <button type="button" onClick={() => { setSubmissionPath("story_concept"); setSection("add"); }} className="group rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent hover:shadow-sm">
                      <span className="flex items-center justify-between gap-2 text-sm font-semibold">Story / Concept <span className="text-accent">→</span></span>
                      <span className="mt-2 block text-sm text-muted">For scripts, story ideas and projects seeking curation, buyers or investors.</span>
                      <span className="mt-3 inline-flex rounded-full bg-bg px-2.5 py-1 text-xs font-medium text-muted">Development project</span>
                    </button>
                  </div>
                </section>
                <div className="grid gap-2 sm:grid-cols-2">
                  <QuickAction title="Documents" detail="Private film documents" onClick={() => setSection("documents")} />
                  <QuickAction title="Distribution" detail="Distribution requests" onClick={() => setSection("distribution")} />
                </div>
              </>
            ) : null}
          </>
        ) : null}

        {section === "add" ? (
          <Panel title="Add Film">
            <NewSubmissionPanel initialPath={submissionPath} />
            <details className="mt-3 rounded-lg border border-line p-3">
              <summary className="cursor-pointer text-sm font-medium">Story / concept submissions</summary>
              <div className="mt-3"><MyStoryConcepts userId={actor.userId} /></div>
            </details>
          </Panel>
        ) : null}

        {section === "documents" ? (
          <Panel title="Documents"><CreatorDocumentVault userId={actor.userId} /></Panel>
        ) : null}

        {section === "distribution" ? (
          <Panel title="Distribution"><OwnerDistributionInterestDesk userId={actor.userId} /></Panel>
        ) : null}

        {section === "services" ? (
          <Panel title="Services"><ServiceCentre audience="Creator" userId={actor.userId} /></Panel>
        ) : null}

        {section === "finance" ? (
          <Panel title="Finance"><TitleFinanceWorkspace actor={actor} /></Panel>
        ) : null}
      </main>
    </div>
  );
}

function creatorNextStep(status: string): string {
  switch (status) {
    case "DRAFT": return "Complete the basic title details and required information.";
    case "UPLOADING": return "Continue adding the required film files and documents.";
    case "PREPARING": return "Check the title workspace for any remaining preparation tasks.";
    case "QC_REVIEW": return "Your title is in quality review. Watch for the review outcome.";
    case "RIGHTS_REVIEW": return "Rights evidence is under review. Respond if additional documents are requested.";
    case "LICENSING_READY": return "Your title is ready for the next authorized licensing step.";
    case "LIVE_FOR_BUYERS": return "Your title is available to eligible buyers. Check enquiries and updates.";
    case "IN_NEGOTIATION": return "Review the latest buyer and licensing updates.";
    case "LICENSED": return "Check the approved delivery requirements and finance updates.";
    case "DELIVERED": return "Your delivery is recorded. Review statements and future updates.";
    default: return "Open the title workspace to see its current status and available actions.";
  }
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section id={title === "Documents" ? "documents" : title === "Services" ? "services" : title === "Distribution" ? "distribution" : title === "Finance" ? "finance" : title === "Add Film" ? "add-film" : undefined} className="min-w-0 scroll-mt-24">
      <header className="mb-3 border-b border-line pb-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight">{title}</h1>
      </header>
      {children}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="rounded-xl border border-line bg-surface px-3 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p>
    </article>
  );
}

function QuickAction({ title, detail, onClick }: { title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl border border-line bg-surface p-4 text-left transition-colors hover:border-accent">
      <span className="block text-sm font-semibold">{title}</span>
      <span className="mt-1 block text-xs text-muted">{detail}</span>
    </button>
  );
}

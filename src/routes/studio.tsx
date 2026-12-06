import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { TitleAssetGallery } from "@/components/bridge/title-asset-gallery";
import { ProductsServicesCatalogue } from "@/components/bridge/products-services-catalogue";
import { ServiceCentre } from "@/components/bridge/service-centre";
import { CreatorDocumentVault } from "@/components/bridge/creator-document-vault";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { StudioProductionDesk } from "@/components/bridge/studio-production-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

const studioTabs = [
  { id: "home", label: "Home" },
  { id: "films", label: "My Films" },
  { id: "concepts", label: "Story / Concept" },
  { id: "production", label: "Production & Assets" },
  { id: "documents", label: "Documents & Rights" },
  { id: "services", label: "Services" },
  { id: "deliveries", label: "Deliveries & Updates" },
  { id: "team", label: "Team" },
] as const;
type StudioTab = (typeof studioTabs)[number]["id"];

function Studio() {
  return <RequireBridge allow="studio">{(actor) => <StudioWorkspace actor={actor} />}</RequireBridge>;
}

function StudioWorkspace({ actor }: { actor: BridgeActor }) {
  const [activeTab, setActiveTab] = useState<StudioTab>("home");
  const [selectedSubmission, setSelectedSubmission] = useState<"finished_film" | "story_concept" | null>(null);
  return (
    <BridgeShell actor={actor} title="Studio workspace">
      <div className="mx-auto max-w-5xl space-y-6 px-1 pb-16">
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Studio workspace</p>
            <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted">One place for your studio films, secure media, rights evidence and team.</p>
          </div>
          <div className="flex gap-2">
            <Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Deliveries</Link>
            <Link to="/account" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Account</Link>
          </div>
        </section>
        <nav aria-label="Studio sections" className="flex flex-wrap gap-2 border-b border-line pb-3">
          {studioTabs.map((tab) => <button key={tab.id} type="button" aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-full px-4 py-2 text-sm font-medium ${activeTab === tab.id ? "bg-accent text-bg" : "border border-line"}`}>
            {tab.label}
          </button>)}
        </nav>
        {activeTab === "home" ? (
          <section className="space-y-4">
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-accent">Studio Desk</p>
              <h2 className="mt-1 font-display text-2xl font-semibold">What would you like to do?</h2>
              <p className="mt-1 text-sm text-muted">Choose an action to get started.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <button type="button" onClick={() => setSelectedSubmission("finished_film")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent hover:bg-bg/60">
                  <span className="font-semibold">Submit a Finished Film →</span><p className="mt-1 text-xs text-muted">Create a title and add film files and evidence.</p>
                </button>
                <button type="button" onClick={() => setActiveTab("concepts")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent hover:bg-bg/60">
                  <span className="font-semibold">Story / Concept status →</span><p className="mt-1 text-xs text-muted">Track paid submissions, review decisions and buyer introductions.</p>
                </button>
                <button type="button" onClick={() => setActiveTab("production")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent hover:bg-bg/60">
                  <span className="font-semibold">Production & DIT →</span><p className="mt-1 text-xs text-muted">Manage production and verified media copies.</p>
                </button>
                <button type="button" onClick={() => setActiveTab("documents")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent hover:bg-bg/60">
                  <span className="font-semibold">Upload Documents →</span><p className="mt-1 text-xs text-muted">Manage agreements and ownership evidence.</p>
                </button>
                <button type="button" onClick={() => setActiveTab("services")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent hover:bg-bg/60">
                  <span className="font-semibold">Request Services →</span><p className="mt-1 text-xs text-muted">Request support for your authorized films.</p>
                </button>
                <button type="button" onClick={() => setActiveTab("team")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent hover:bg-bg/60">
                  <span className="font-semibold">Manage Team →</span><p className="mt-1 text-xs text-muted">Manage authorized studio members.</p>
                </button>
              </div>
            </div>
            {selectedSubmission ? (
              <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                <NewSubmissionPanel initialPath="finished_film" onClose={() => setSelectedSubmission(null)} />
              </section>
            ) : null}
            <details className="rounded-2xl border border-line bg-surface p-4">
              <summary className="cursor-pointer text-sm font-semibold">Recent studio films</summary>
              <div className="mt-3"><TitleList empty="No film submissions yet." cacheScope="studio-home" /></div>
            </details>
            <Link to="/deliveries" className="inline-flex text-sm font-semibold text-accent hover:underline">View deliveries & updates →</Link>
          </section>
        ) : null}
        {activeTab === "films" ? (
          <section className="space-y-5">
            <div className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-display text-xl font-semibold">Add a finished film</h3>
              <p className="mt-1 text-sm text-muted">This workspace is only for completed films, verified media and QC.</p>
              <div className="mt-4"><NewSubmissionPanel initialPath="finished_film" /></div>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4">
              <h3 className="font-display text-xl font-semibold">My Studio films</h3>
              <p className="mt-1 text-sm text-muted">Only titles authorized for your verified Studio organization are shown.</p>
              <div className="mt-3"><TitleList empty="No Studio films yet." allowDraftDelete /></div>
            </div>
            <TitleAssetGallery userId={actor.userId} scopeLabel="Studio" />
          </section>
        ) : null}
        {activeTab === "concepts" ? (
          <section className="space-y-4">
            <h2 className="font-display text-2xl font-semibold">Story / Concept submissions</h2>
            <p className="text-sm text-muted">Separate from film uploads. Follow payment, review and buyer-introduction updates here.</p>
            <div className="rounded-2xl border border-line bg-surface p-5">
              <button type="button" onClick={() => setSelectedSubmission("story_concept")} className="rounded-xl border border-line p-4 text-left hover:border-accent">
                <span className="font-semibold">Submit a Story / Concept →</span>
                <p className="mt-1 text-xs text-muted">₹1,768.82 including GST · one-time fee before review.</p>
              </button>
              {selectedSubmission === "story_concept" ? <div className="mt-4"><NewSubmissionPanel initialPath="story_concept" onClose={() => setSelectedSubmission(null)} /></div> : null}
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">My submitted concepts</h3>
              <MyStoryConcepts userId={actor.userId} />
            </div>
          </section>
        ) : null}
        {activeTab === "production" ? (
          <section className="space-y-5">
            <div className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-display text-xl font-semibold">Production & DIT</h3>
              <p className="mt-1 text-sm text-muted">Register camera-card intake, then verify the Primary and Recovery copies before sign-off.</p>
            </div>
            <StudioProductionDesk actor={actor} />
            <DitAgentDesk actor={actor} />
          </section>
        ) : null}
        {activeTab === "documents" ? <CreatorDocumentVault userId={actor.userId} /> : null}
        {activeTab === "services" ? (
          <section className="space-y-4">
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-accent">Welcome to Crayons Bridge · Studio benefits</p>
              <h2 className="mt-2 font-display text-2xl font-semibold">Your studio operations, connected in one workspace.</h2>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">Discover tools and services that help your team manage films, production media, documentation and delivery workflows. Choose what you need and request a review; availability, scope, price and timeline are confirmed before work begins.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-line p-3"><p className="font-semibold">Film portfolio</p><p className="mt-1 text-xs text-muted">Manage studio titles and track their workflow status.</p></div>
                <div className="rounded-xl border border-line p-3"><p className="font-semibold">Production & DIT</p><p className="mt-1 text-xs text-muted">Coordinate media intake, verified copies and production support.</p></div>
                <div className="rounded-xl border border-line p-3"><p className="font-semibold">Rights & documents</p><p className="mt-1 text-xs text-muted">Keep agreements and ownership evidence organised by title.</p></div>
                <div className="rounded-xl border border-line p-3"><p className="font-semibold">Team & services</p><p className="mt-1 text-xs text-muted">Coordinate authorised team access and request specialist services.</p></div>
              </div>
              <p className="mt-4 text-xs text-muted">A request does not approve rights, QC, publication or distribution. Each service and access permission remains subject to verification and approval.</p>
            </div>
            <ProductsServicesCatalogue audience="Studio" />
            <ServiceCentre audience="Studio" userId={actor.userId} />
          </section>
        ) : null}
        {activeTab === "deliveries" ? (
          <section className="space-y-4">
            <div>
              <h3 className="font-display text-xl font-semibold">Deliveries & Updates</h3>
              <p className="mt-1 text-sm text-muted">Track only deliveries authorized by Crayons Bridge.</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5">
              <p className="text-sm text-muted">Submission or upload alone does not publish a title or authorize a buyer handover.</p>
              <Link to="/deliveries" className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline">Open Updates & Deliveries →</Link>
            </div>
          </section>
        ) : null}
        {activeTab === "team" ? <StudioMemberDesk actor={actor} /> : null}
      </div>
    </BridgeShell>
  );
}

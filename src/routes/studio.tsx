import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { TitleAssetGallery } from "@/components/bridge/title-asset-gallery";
import { ProductsServicesCatalogue } from "@/components/bridge/products-services-catalogue";
import { ServiceCentre } from "@/components/bridge/service-centre";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { listMyOwnerSubmissionStatuses } from "@/lib/bridge/owner-submission-intake";
import { OwnerDistributionInterestDesk } from "@/components/bridge/distribution-interest-desk";
import { TitleFinanceWorkspace } from "@/components/bridge/title-finance-workspace";
import { StudioProductionTimeline } from "@/components/bridge/studio-production-timeline";
import { StudioOperationsWorkspace } from "@/components/bridge/studio-operations-workspace";
import { StudioProductionProjectsDesk } from "@/components/bridge/studio-production-projects-desk";
import { BridgeNotificationCentre } from "@/components/bridge/notification-centre";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  const [activeWorkspace, setActiveWorkspace] = useState("home");
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-7xl space-y-4 px-1 pb-8">
            <nav aria-label="Studio workspace sections" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
              {[
                ["home", "Home"], ["studio-titles", "My Films"], ["studio-story-concepts", "Story & Concept"],
                ["studio-add-title", "Add Film"], ["studio-insights", "Insights"], ["studio-finance", "Revenue & Statements"],
                ["distribution-interest", "Channels"], ["studio-artwork", "Marketing"], ["studio-operations", "Schedule"],
                ["studio-dit", "Production & DIT"], ["studio-services", "Services"], ["studio-members", "Members & Roles"],
                ["studio-updates", "Updates"],
              ].map(([id, label]) => (
                <button key={id} type="button" aria-current={activeWorkspace === id ? "page" : undefined}
                  onClick={() => setActiveWorkspace(id)}
                  className={`block shrink-0 rounded-lg px-3 py-2 text-sm ${activeWorkspace === id ? "bg-bg text-fg font-semibold" : "text-muted hover:bg-bg hover:text-fg"}`}>{label}</button>
              ))}
              <Link to="/deliveries" className="block shrink-0 rounded-lg px-3 py-2 text-sm text-muted hover:bg-bg hover:text-fg">Deliveries</Link>
            </nav>
            <div className="min-w-0 space-y-6">
            <section id="home" hidden={activeWorkspace !== "home"} className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
                <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">Your films, performance and studio operations in one place.</p>
              </div>
              <Link to="/deliveries" className="rounded-sm border border-line px-4 py-2 text-sm font-semibold">View deliveries</Link>
            </section>



            <div hidden={activeWorkspace !== "home"}><StudioOwnerSubmissionStatus userId={actor.userId} organizationId={actor.organizationId ?? null} /></div>
            <section id="distribution-interest" hidden={activeWorkspace !== "distribution-interest"}><OwnerDistributionInterestDesk userId={actor.userId} /></section>
            <section id="studio-updates" hidden={activeWorkspace !== "studio-updates"} className="space-y-3"><h3 className="font-display text-xl font-semibold">Updates & Notifications</h3><BridgeNotificationCentre userId={actor.userId} /></section>

            <section id="studio-artwork" hidden={activeWorkspace !== "studio-artwork"} className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Verified artwork gallery</h3>
                <p className="mt-1 text-sm text-muted">Verified posters and artwork from your Studio titles.</p>
              </div>
              <TitleAssetGallery userId={actor.userId} scopeLabel="Studio" />
            </section>

            <section id="studio-services" hidden={activeWorkspace !== "studio-services"} className="space-y-3">
              <h3 className="font-display text-xl font-semibold">Products & Services</h3>
              <ProductsServicesCatalogue audience="Studio" />
            <ServiceCentre audience="Studio" userId={actor.userId} />
            </section>

            <section id="studio-add-title" hidden={activeWorkspace !== "studio-add-title"} className="scroll-mt-24 space-y-4">
              <div>
                <h3 className="font-display text-xl font-semibold">Add a studio title</h3>
                <p className="mt-1 text-sm text-muted">Add a finished film. QC, rights and licensing checks still apply.</p>
              </div>
              <NewSubmissionPanel />
            </section>

            <section id="studio-titles" hidden={activeWorkspace !== "studio-titles"} className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-semibold">My Films</h3>
                <p className="mt-1 text-sm text-muted">Your authorized finished-film titles.</p>
              </div>
              <TitleList empty="No finished films are currently returned for this studio account." />
            </section>


            <section id="studio-story-concepts" hidden={activeWorkspace !== "studio-story-concepts"} className="space-y-4">
              <div><h3 className="font-display text-xl font-semibold">Story & Concept · Originals</h3><p className="mt-1 text-sm text-muted">Your original story and concept submissions.</p></div>
              <MyStoryConcepts />
            </section>

            <section id="studio-members" hidden={activeWorkspace !== "studio-members"} className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Members & Roles</h3>
                <p className="mt-1 text-sm text-muted">View members in your verified Studio organization.</p>
              </div>
              <StudioMemberDesk />
            </section>

            <section id="studio-dit" hidden={activeWorkspace !== "studio-dit"} className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Studio DIT Agent</h3>
                <p className="mt-1 text-sm text-muted">Register source-card manifests, compare Primary and Recovery manifest evidence, and record operator sign-off. Server actions are restricted to active Studio owner, admin, producer or DIT memberships.</p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-insights" hidden={activeWorkspace !== "studio-insights"} className="space-y-3 rounded-xl border border-line bg-surface p-5">
              <h3 className="font-display text-xl font-semibold">Finished Film Insights</h3>
              <p className="text-sm text-muted">Loop performance analytics will appear here only after verified title-card impressions, detail views, playback events, watch time and paid TVOD rental events are connected to Bridge. No estimated or placeholder figures are shown.</p>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Loop analytics integration: NOT VERIFIED</p>
            </section>

            <section id="studio-finance" hidden={activeWorkspace !== "studio-finance"} className="space-y-3">
              <TitleFinanceWorkspace actor={actor} />
            </section>

            <section id="studio-operations" hidden={activeWorkspace !== "studio-operations"} className="space-y-3">
              <h3 className="font-display text-xl font-semibold">Schedule & Production</h3>
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className="cursor-pointer text-sm font-semibold">Projects, schedule & activity</summary>
                <div className="mt-4 space-y-4">
                  <StudioProductionProjectsDesk />
                  <StudioOperationsWorkspace />
                  <StudioProductionTimeline />
                </div>
              </details>
            </section>
            </div>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}


function StudioOwnerSubmissionStatus({ userId, organizationId }: { userId: string; organizationId: string | null }) {
  const statusQ = useQuery({
    queryKey: ["my-owner-submission-status", "studio", userId, organizationId],
    queryFn: () => listMyOwnerSubmissionStatuses(),
    retry: false,
  });
  const rows = statusQ.data?.submissions ?? [];
  return (
    <section aria-labelledby="studio-owner-submission-status-title" className="rounded-sm border border-line bg-surface p-5">
      <h2 id="studio-owner-submission-status-title" className="font-display text-xl font-semibold">Bridge Admin Submission Status</h2>
      <p className="mt-1 text-sm text-muted">Track your Bridge submissions.</p>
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

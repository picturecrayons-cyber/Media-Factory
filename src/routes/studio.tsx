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

const studioModules = [
  ["Organization", "Studio profile and organization workspace.", "Organization data is shown only when the verified organization mapping is available."],
  ["Members & Roles", "Manage approved studio members and access roles.", "Membership management is not enabled in this dashboard yet."],
  ["Productions", "Track title lifecycle activity for this verified Studio organization.", "Live title events are shown in Production tracking & activity below."],
  ["QC & Rights", "Follow quality-control and rights-review progress.", "Use the status shown on each title; separate review approvals remain authoritative."],
  ["Deliveries", "Track approved delivery packages.", "Open the current Deliveries workspace for available records."],
  ["Schedule", "Coordinate future production and delivery milestones.", "A shared scheduling backend is not connected; no placeholder dates are shown."],
  ["Statements", "Review verified licensing allocations and statement status.", "See verified title earnings & statements above; no estimated values are shown."],
  ["Insights", "Review title pipeline counts for your organization.", "Live portfolio counts are available in Studio operations below; no estimated revenue is included."],
  ["Help", "Get help with studio onboarding and production workflows.", "Use the existing Bridge support channel."],
] as const;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-7xl space-y-4 px-1 pb-8">
            <nav aria-label="Studio workspace sections" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
              {[
                ["home", "Overview"],
                ["studio-titles", "My Films"],
                ["studio-story-concepts", "Story & Concept"],
                ["studio-add-title", "Add Title"],
                ["studio-artwork", "Artwork"],
                ["studio-operations", "Production & DIT"],
                ["distribution-interest", "Distribution"],
                ["studio-services", "Services"],
                ["studio-members", "Members & Roles"],
                ["studio-finance", "My Revenue Share"],
                ["studio-updates", "Updates"],
              ].map(([id, label]) => (
                <a key={id} href={`#${id}`} className="block shrink-0 rounded-lg px-3 py-2 text-sm text-muted hover:bg-bg hover:text-fg">{label}</a>
              ))}
              <Link to="/deliveries" className="block shrink-0 rounded-lg px-3 py-2 text-sm text-muted hover:bg-bg hover:text-fg">Deliveries</Link>
            </nav>
            <div className="min-w-0 space-y-6">
            <section id="home" className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
                <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">Manage studio-owned titles and coordinate organization, production and DIT work. Member access and title visibility remain server-authorized.</p>
              </div>
              <Link to="/deliveries" className="rounded-sm border border-line px-4 py-2 text-sm font-semibold">View deliveries</Link>
            </section>



            <StudioOwnerSubmissionStatus userId={actor.userId} organizationId={actor.organizationId ?? null} />
            <section id="distribution-interest"><OwnerDistributionInterestDesk userId={actor.userId} /></section>
            <section id="studio-updates" className="space-y-3"><h3 className="font-display text-xl font-semibold">Updates & Notifications</h3><BridgeNotificationCentre userId={actor.userId} /></section>

            <section id="studio-artwork" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Verified artwork gallery</h3>
                <p className="mt-1 text-sm text-muted">Only verified image assets from the server-authorized Studio catalogue are previewed.</p>
              </div>
              <TitleAssetGallery userId={actor.userId} scopeLabel="Studio" />
            </section>

            <section id="studio-services" className="space-y-3">
              <h3 className="font-display text-xl font-semibold">Products & Services</h3>
              <ProductsServicesCatalogue audience="Studio" />
            <ServiceCentre audience="Studio" userId={actor.userId} />
            </section>

            <section id="studio-add-title" className="scroll-mt-24 space-y-4">
              <div>
                <h3 className="font-display text-xl font-semibold">Add a studio title</h3>
                <p className="mt-1 text-sm text-muted">Finished films and story concepts remain separate. A title upload does not bypass QC, rights or licensing approvals.</p>
              </div>
              <NewSubmissionPanel />
            </section>

            <section id="studio-titles" className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-semibold">My Films</h3>
                <p className="mt-1 text-sm text-muted">Only titles authorized for this studio account should appear here.</p>
              </div>
              <TitleList empty="No finished films are currently returned for this studio account." />
            </section>


            <section id="studio-story-concepts" className="space-y-4">
              <div><h3 className="font-display text-xl font-semibold">Story & Concept · Originals</h3><p className="mt-1 text-sm text-muted">Manage original story and concept submissions separately from finished-film title records.</p></div>
              <MyStoryConcepts />
            </section>

            <section id="studio-members" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Members & Roles</h3>
                <p className="mt-1 text-sm text-muted">Read-only roster for verified Studio owners and administrators. Role changes and invitations remain disabled until separately approved.</p>
              </div>
              <StudioMemberDesk />
            </section>

            <section id="studio-dit" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Studio DIT Agent</h3>
                <p className="mt-1 text-sm text-muted">Register source-card manifests, compare Primary and Recovery manifest evidence, and record operator sign-off. Server actions are restricted to active Studio owner, admin, producer or DIT memberships.</p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-finance" className="space-y-3">
              <TitleFinanceWorkspace actor={actor} />
            </section>

            <section id="studio-operations" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Studio operations</h3>
                <p className="mt-1 text-sm text-muted">The modules below define the intended Studio dashboard. Unimplemented data sources are explicitly marked; no synthetic members, productions or financial values are displayed.</p>
              </div>
              <StudioProductionProjectsDesk />
              <StudioOperationsWorkspace />
              <StudioProductionTimeline />
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {studioModules.map(([name, description, status]) => (
                  <article key={name} className="rounded-sm border border-line p-4">
                    <h4 className="font-semibold">{name}</h4>
                    <p className="mt-1 text-sm">{description}</p>
                    <p className="mt-3 text-xs text-muted">{status}</p>
                  </article>
                ))}
              </div>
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
      <p className="mt-1 text-sm text-muted">Only submissions belonging to your verified Studio organization are shown. Admin decisions and internal notes are not exposed.</p>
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

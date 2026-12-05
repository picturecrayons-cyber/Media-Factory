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
import { listMyOwnerSubmissionStatuses } from "@/lib/bridge/owner-submission-intake";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

const studioTabs = [
  { id: "overview", label: "Overview", description: "Workspace status and next actions" },
  { id: "titles", label: "Titles", description: "Finished films and story concepts" },
  { id: "services", label: "Services", description: "Request and track film services" },
  { id: "documents", label: "Documents", description: "Private agreements and evidence" },
  { id: "production", label: "Production & DIT", description: "Camera-card ingest and media handover" },
  { id: "team", label: "Team", description: "Verified Studio membership" },
] as const;

type StudioTab = (typeof studioTabs)[number]["id"];

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => <StudioWorkspace actor={actor} />}
    </RequireBridge>
  );
}

function StudioWorkspace({ actor }: { actor: BridgeActor }) {
  const [activeTab, setActiveTab] = useState<StudioTab>("overview");

  return (
    <BridgeShell actor={actor} title="Studio dashboard">
      <div className="mx-auto max-w-5xl space-y-6 px-1 pb-16">
        <section id="home" className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
            <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">
              {actor.organizationName || actor.displayName}
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              Manage your studio titles, services, documents, team and production handovers. Each workspace loads its own authorized records when opened.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/deliveries" className="rounded-sm border border-line px-4 py-2 text-sm font-semibold">
              View deliveries
            </Link>
            <Link to="/account" className="rounded-sm border border-line px-4 py-2 text-sm font-semibold">
              Account
            </Link>
          </div>
        </section>

        <nav aria-label="Studio workspace sections" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {studioTabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-16 rounded-sm border p-3 text-left transition-colors ${selected ? "border-accent bg-accent/10" : "border-line hover:border-accent"}`}
              >
                <span className="block text-sm font-semibold">{tab.label}</span>
                <span className="mt-1 block text-xs text-muted">{tab.description}</span>
              </button>
            );
          })}
        </nav>

        <section
          className="min-h-64 space-y-6"
        >
          {activeTab === "overview" ? (
            <>
              <StudioOwnerSubmissionStatus userId={actor.userId} organizationId={actor.organizationId ?? null} />
              <section className="rounded-sm border border-line bg-surface p-5">
                <h3 className="font-display text-xl font-semibold">Your Studio workspace</h3>
                <p className="mt-1 text-sm text-muted">
                  Open a section to load its latest server-authorized information. Empty states mean no matching records exist yet; errors are shown separately and can be retried.
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {studioTabs.slice(1).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className="rounded-sm border border-line p-4 text-left hover:border-accent"
                    >
                      <span className="block text-sm font-semibold">{tab.label}</span>
                      <span className="mt-1 block text-xs text-muted">{tab.description}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="rounded-sm border border-line p-5">
                <h3 className="font-semibold">Other workspace links</h3>
                <p className="mt-1 text-sm text-muted">
                  Deliveries and account settings are available through the links above. QC, Rights, Licensing and publication decisions remain in their dedicated review workspaces.
                </p>
              </section>
            </>
          ) : null}

          {activeTab === "titles" ? (
            <>
              <section className="space-y-4">
                <div>
                  <h3 className="font-display text-xl font-semibold">Add a studio title</h3>
                  <p className="mt-1 text-sm text-muted">
                    Finished films and story concepts remain separate. Uploading a title does not bypass QC, rights or licensing approvals.
                  </p>
                </div>
                <NewSubmissionPanel />
              </section>
              <section id="studio-titles" className="space-y-4">
                <div>
                  <h3 className="font-display text-xl font-semibold">Finished films</h3>
                  <p className="mt-1 text-sm text-muted">
                    Only titles authorized for this verified Studio organization are returned.
                  </p>
                </div>
                <TitleList empty="No finished films are currently returned for this Studio organization." allowDraftDelete />
              </section>
              <MyStoryConcepts userId={actor.userId} />
              <section id="studio-artwork" className="space-y-3">
                <div>
                  <h3 className="font-display text-xl font-semibold">Verified artwork gallery</h3>
                  <p className="mt-1 text-sm text-muted">
                    Only verified image assets from the server-authorized Studio catalogue are previewed.
                  </p>
                </div>
                <TitleAssetGallery userId={actor.userId} scopeLabel="Studio" />
              </section>
            </>
          ) : null}

          {activeTab === "services" ? (
            <section id="studio-services" className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-semibold">Products & Services</h3>
                <p className="mt-1 text-sm text-muted">
                  Browse available support, then submit and track requests for your authorized finished-film titles.
                </p>
              </div>
              <ProductsServicesCatalogue audience="Studio" />
              <ServiceCentre audience="Studio" userId={actor.userId} />
            </section>
          ) : null}

          {activeTab === "documents" ? <CreatorDocumentVault userId={actor.userId} /> : null}

          {activeTab === "production" ? (
            <section id="studio-dit" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Studio DIT Agent</h3>
                <p className="mt-1 text-sm text-muted">
                  Register source-card manifests, verify OCI Primary and Recovery copies independently, and record operator sign-off. Server actions require an active authorized Studio membership.
                </p>
              </div>
              <StudioProductionDesk actor={actor} />
              <div className="border-t border-line pt-6">
                <h3 className="font-display text-lg font-semibold">DIT Agent</h3>
                <p className="mt-1 text-sm text-muted">
                  Register source-card manifests, verify OCI Primary and Recovery copies independently, and record operator sign-off.
                </p>
                <div className="mt-4">
                  <DitAgentDesk actor={actor} />
                </div>
              </div>
            </section>
          ) : null}

          {activeTab === "team" ? (
            <section id="studio-members" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Members & Roles</h3>
                <p className="mt-1 text-sm text-muted">
                  View the verified membership roster for this Studio organization. Invitations and role changes remain disabled until the approved membership workflow is enabled.
                </p>
              </div>
              <StudioMemberDesk actor={actor} />
            </section>
          ) : null}
        </section>
      </div>
    </BridgeShell>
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
      <h2 id="studio-owner-submission-status-title" className="font-display text-xl font-semibold">
        Bridge Admin Submission Status
      </h2>
      <p className="mt-1 text-sm text-muted">
        Only submissions belonging to your verified Studio organization are shown. Admin decisions and internal notes are not exposed.
      </p>
      {statusQ.isPending ? <p className="mt-3 text-sm text-muted">Loading your submission status…</p> : null}
      {statusQ.isError ? (
        <div role="alert" className="mt-3 text-sm text-muted">
          <p>Your submission status is not available right now.</p>
          <button type="button" onClick={() => void statusQ.refetch()} className="mt-2 font-semibold text-accent underline">
            Retry
          </button>
        </div>
      ) : null}
      {statusQ.isSuccess && rows.length === 0 ? <p className="mt-3 text-sm text-muted">No owner submissions yet.</p> : null}
      {statusQ.isSuccess && rows.length > 0 ? (
        <ul className="mt-3 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.title_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="font-medium">{row.title_name}</span>
              <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">
                {row.submission_status.replaceAll("_", " ")}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

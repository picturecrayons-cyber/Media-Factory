import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { StudioDashboardOverview } from "@/components/bridge/studio-dashboard-overview";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-5xl space-y-8 px-1 pb-16">
            <section id="home" className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
                <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">Manage studio-owned titles and coordinate organization, production and DIT work. Member access and title visibility remain server-authorized.</p>
              </div>
              <Link to="/deliveries" className="rounded-sm border border-line px-4 py-2 text-sm font-semibold">View deliveries</Link>
            </section>

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Studio workspace navigation">
              <a href="#studio-overview" className="rounded-sm border border-line p-4 hover:border-accent"><strong>Overview</strong><p className="mt-1 text-sm text-muted">Portfolio, operations and finance</p></a>
              <a href="#studio-titles" className="rounded-sm border border-line p-4 hover:border-accent"><strong>Titles & Licensing</strong><p className="mt-1 text-sm text-muted">Finished films and story concepts</p></a>
              <a href="#studio-members" className="rounded-sm border border-line p-4 hover:border-accent"><strong>Team & Invitations</strong><p className="mt-1 text-sm text-muted">Organization-scoped membership</p></a>
              <a href="#studio-dit" className="rounded-sm border border-line p-4 hover:border-accent"><strong>DIT & Delivery</strong><p className="mt-1 text-sm text-muted">Media handover and delivery status</p></a>
            </section>
            <section id="studio-overview" aria-label="Studio overview">
              <StudioDashboardOverview actor={actor} />
            </section>

            <section id="studio-titles" className="space-y-6">
              <div className="space-y-4">
                <div>
                  <h3 className="font-display text-xl font-semibold">New submission</h3>
                  <p className="mt-1 text-sm text-muted">Choose a dedicated submission workflow. Every title remains subject to Bridge QC, Legal and Rights approvals.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Link to="/submit-film" className="rounded-sm border border-line p-4 hover:border-accent">
                    <strong>New Finished Film</strong>
                    <p className="mt-1 text-sm text-muted">Submit a completed film for rights and buyer review</p>
                  </Link>
                  <Link to="/submit-concept" className="rounded-sm border border-line p-4 hover:border-accent">
                    <strong>Story / Concept</strong>
                    <p className="mt-1 text-sm text-muted">Submit a story or concept for separate curation</p>
                  </Link>
                </div>
              </div>

              <div className="border-t border-line pt-5">
                <h3 className="font-display text-xl font-semibold">Finished films</h3>
                <p className="mt-1 text-sm text-muted">Only titles authorized for this studio account should appear here.</p>
              </div>
              <TitleList empty="No finished films are currently returned for this studio account." />
              <MyStoryConcepts />
            </section>


            <section id="studio-members" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Team & Invitations</h3>
                <p className="mt-1 text-sm text-muted">Studio Owners and Admins can invite colleagues into this organization. Each invitation is email-bound, single-use and role-scoped. Suspension, removal and ownership transfers remain restricted to their dedicated authorization workflows.</p>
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

          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
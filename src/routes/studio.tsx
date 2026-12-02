import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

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
              <div className="flex flex-wrap gap-2"><Link to="/submit-film" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">New Finished Film</Link><Link to="/submit-concept" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Story / Concept</Link><Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">View deliveries</Link></div>
            </section>

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Studio workspace navigation">
              <a href="#studio-titles" className="rounded-sm border border-line p-4 hover:border-accent"><strong>Studio Titles</strong><p className="mt-1 text-sm text-muted">Finished films and story concepts</p></a>
              <a href="#studio-dit" className="rounded-sm border border-line p-4 hover:border-accent"><strong>DIT Workspace</strong><p className="mt-1 text-sm text-muted">Source-card preparation and media handover</p></a>
              <Link to="/account" className="rounded-sm border border-line p-4 hover:border-accent"><strong>Account</strong><p className="mt-1 text-sm text-muted">Studio account profile</p></Link>
              <a href="#studio-members" className="rounded-sm border border-line p-4 hover:border-accent"><strong>Team Access</strong><p className="mt-1 text-sm text-muted">Verified Studio membership and roles</p></a>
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
                <h3 className="font-display text-xl font-semibold">Studio Catalogue · Finished Films</h3>
                <p className="mt-1 text-sm text-muted">Only titles authorized for this studio account should appear here.</p>
              </div>
              <TitleList empty="No finished films are currently returned for this studio account." />
              <MyStoryConcepts />
            </section>


            <section id="studio-members" className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-xl font-semibold">Team Access & Roles</h3>
                </div>
                <p className="mt-1 text-sm text-muted">Verified Studio membership is shown read-only. Member invitations, role changes and owner transfers remain disabled until their server-side authorization workflow is available.</p>
              </div>
              <StudioMemberDesk />
            </section>

            <section id="studio-dit" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">My DIT Workspace · Media Handover</h3>
                <p className="mt-1 text-sm text-muted">Prepare source-card manifests, upload original camera media and track OCI Primary read-back and SHA-256 verification. Active Studio DIT membership is required. Final verification and sign-off remain with Crayons-authorized DIT Operations.</p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

         </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
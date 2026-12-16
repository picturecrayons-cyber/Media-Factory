import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { RevenueRoadmap } from "@/components/bridge/revenue-roadmap";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-6xl space-y-6 px-1 pb-16">
            <header className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-line bg-surface p-5 sm:p-7">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
                <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">One workspace for studio titles, media operations, team records and verified commercial activity.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Deliveries</Link>
                <Link to="/account" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Account & billing</Link>
              </div>
            </header>

            <nav aria-label="Studio dashboard sections" className="flex flex-wrap gap-2">
              <a href="#studio-titles" className="rounded-full border border-line px-3 py-2 text-xs font-medium text-muted hover:border-accent">Titles & submissions</a>
              <a href="#studio-dit" className="rounded-full border border-line px-3 py-2 text-xs font-medium text-muted hover:border-accent">Production & DIT</a>
              <a href="#studio-members" className="rounded-full border border-line px-3 py-2 text-xs font-medium text-muted hover:border-accent">Members</a>
              <a href="#revenue-roadmap" className="rounded-full border border-line px-3 py-2 text-xs font-medium text-muted hover:border-accent">Revenue</a>
            </nav>

            <section id="studio-titles" className="scroll-mt-24 space-y-4 rounded-2xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-accent">Studio catalogue</p>
                  <h3 className="mt-1 font-display text-xl font-semibold">Titles & submissions</h3>
                  <p className="mt-1 text-sm text-muted">Only titles authorized for this studio account are shown.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link to="/submit-film" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">New finished film</Link>
                  <Link to="/submit-concept" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Story / concept</Link>
                </div>
              </div>
              <TitleList empty="No finished films are currently returned for this studio account." />
              <div className="border-t border-line pt-4">
                <h4 className="font-semibold">Story & concept submissions</h4>
                <MyStoryConcepts />
              </div>
            </section>

            <RevenueRoadmap audience="studio" />

            <section id="studio-dit" className="scroll-mt-24 space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Production operations</p>
                <h3 className="mt-1 font-display text-xl font-semibold">Studio DIT Agent</h3>
                <p className="mt-1 text-sm text-muted">Register source-card manifests, compare Primary and Recovery evidence, and record operator sign-off. Actions remain restricted to authorized Studio owner, admin, producer or DIT memberships.</p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-members" className="scroll-mt-24 space-y-3 rounded-2xl border border-line bg-surface p-5">
              <div>
                <h3 className="font-display text-xl font-semibold">Members & roles</h3>
                <p className="mt-1 text-sm text-muted">The verified member roster is read-only. Invitations, access changes and owner transfers are not enabled from this workspace.</p>
              </div>
              <StudioMemberDesk />
            </section>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
              <p>Studio membership and title access remain server-authorized.</p>
              <Link to="/account" className="font-semibold hover:text-fg">Manage business profile →</Link>
            </footer>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

const comingSoonModules = [
  ["Productions", "Project tracking and milestones."],
  ["Schedule", "Shared production and delivery calendar."],
  ["Statements", "Verified studio settlements."],
  ["Insights", "Verified portfolio performance."],
] as const;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-7xl space-y-6 pb-16">
            <section id="home" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Studio workspace</p>
                <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-1 text-sm text-muted">Titles · Production · DIT</p>
              </div>
              <Link to="/deliveries" className="inline-flex min-h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-bg hover:opacity-90">View deliveries →</Link>
            </section>

            <nav aria-label="Studio workspace shortcuts" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <a href="#studio-titles" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent"><strong className="text-sm">Studio Titles</strong><p className="mt-1 text-xs text-muted">Films & concepts</p></a>
              <a href="#studio-operations" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent"><strong className="text-sm">Production & DIT</strong><p className="mt-1 text-xs text-muted">Operations & handover</p></a>
              <a href="#studio-members" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent"><strong className="text-sm">Members</strong><p className="mt-1 text-xs text-muted">Verified access roster</p></a>
              <Link to="/account" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent"><strong className="text-sm">Account</strong><p className="mt-1 text-xs text-muted">Studio profile</p></Link>
            </nav>

            <section id="studio-titles" className="scroll-mt-24 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Create or submit</p>
                <h3 className="mt-1 font-display text-xl font-semibold">What are you submitting?</h3>
              </div>
              <NewSubmissionPanel />
              <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
                <div><h3 className="font-display text-xl font-semibold">Finished films</h3><p className="mt-1 text-xs text-muted">Only titles authorized for this studio are shown.</p></div>
                <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open title workspace →</Link>
              </div>
              <TitleList empty="No finished films are currently available for this studio account." />
              <div className="rounded-xl border border-line bg-surface p-4">
                <h4 className="font-semibold">Story / Concept submissions</h4>
                <MyStoryConcepts />
              </div>
            </section>

            <section id="studio-members" className="scroll-mt-24 space-y-3">
              <div><h3 className="font-display text-xl font-semibold">Members & roles</h3><p className="mt-1 text-xs text-muted">Access remains server-authorized. This roster is read-only until role-management verification is complete.</p></div>
              <StudioMemberDesk />
            </section>

            <section id="studio-operations" className="scroll-mt-24 space-y-3">
              <div><h3 className="font-display text-xl font-semibold">Studio DIT Agent</h3><p className="mt-1 text-xs text-muted">Camera-card manifest · Primary and Recovery verification · Operator sign-off</p></div>
              <DitAgentDesk actor={actor} />
            </section>

            <section className="space-y-3">
              <h3 className="font-display text-xl font-semibold">More studio tools</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {comingSoonModules.map(([name, description]) => (
                  <article key={name} className="rounded-xl border border-dashed border-line p-4">
                    <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">{name}</h4><span className="text-[10px] font-semibold uppercase text-muted">Coming soon</span></div>
                    <p className="mt-2 text-xs text-muted">{description}</p>
                  </article>
                ))}
              </div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

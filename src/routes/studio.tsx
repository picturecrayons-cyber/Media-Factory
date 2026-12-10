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
        <BridgeShell actor={actor} title="Studio Desk">
          <main className="mx-auto max-w-6xl space-y-5 px-1 pb-12">
            <section className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl font-semibold">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-1 text-sm text-muted">Studio films, team operations and media handover.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/submit-film" className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg hover:opacity-90">
                  + Add a film
                </Link>
                <Link to="/submit-concept" className="rounded-full border border-line-strong px-4 py-2.5 text-sm font-semibold hover:border-accent">
                  Story / Concept
                </Link>
                <Link to="/deliveries" className="rounded-full border border-line-strong px-4 py-2.5 text-sm font-semibold hover:border-accent">
                  Deliveries
                </Link>
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h3 className="font-display text-lg font-semibold">Studio Films</h3>
                <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open all</Link>
              </div>
              <TitleList empty="No finished films are currently available to this studio." />
            </section>

            <section className="space-y-3">
              <h3 className="font-display text-lg font-semibold">Production & DIT</h3>
              <details className="group rounded-2xl border border-line bg-surface">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold">
                  <span>Camera ingest & verification</span>
                  <span aria-hidden="true" className="text-muted transition group-open:rotate-180">⌄</span>
                </summary>
                <div className="border-t border-line p-4 sm:p-5">
                  <DitAgentDesk actor={actor} />
                </div>
              </details>
            </section>

            <details className="group rounded-2xl border border-line bg-surface">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold">
                <span>Team & roles</span>
                <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">View</span>
              </summary>
              <div className="border-t border-line p-4 sm:p-5">
                <StudioMemberDesk />
              </div>
            </details>

            <details className="group rounded-2xl border border-line bg-surface">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold">
                <span>Story & Concept submissions</span>
                <span aria-hidden="true" className="text-muted transition group-open:rotate-180">⌄</span>
              </summary>
              <div className="border-t border-line p-4 sm:p-5">
                <MyStoryConcepts />
              </div>
            </details>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

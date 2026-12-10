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
          <main className="mx-auto max-w-6xl space-y-7 px-1 pb-16">
            <header className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
              <p className="text-xs font-semibold uppercase tracking-widest text-accent">Studio workspace</p>
              <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                    Your studio's films, story submissions and production handover in one place.
                  </p>
                </div>
                <Link to="/account" className="rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-accent">
                  Studio account
                </Link>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link to="/submit-film" className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg hover:opacity-90">
                  + Add finished film
                </Link>
                <Link to="/submit-concept" className="rounded-full border border-line-strong px-5 py-2.5 text-sm font-semibold hover:border-accent">
                  Submit story / concept
                </Link>
                <Link to="/deliveries" className="rounded-full border border-line-strong px-5 py-2.5 text-sm font-semibold hover:border-accent">
                  View deliveries
                </Link>
              </div>
            </header>

            <section id="studio-titles" className="scroll-mt-4 space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold">Studio titles</h2>
                <p className="mt-1 text-sm text-muted">Only films authorized for this Studio organization are shown here.</p>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                <h3 className="font-semibold">Finished films</h3>
                <div className="mt-3">
                  <TitleList empty="No finished films are currently available to this studio." />
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                <h3 className="font-semibold">Story and concept submissions</h3>
                <p className="mt-1 text-sm text-muted">These are kept separate from finished-film records.</p>
                <div className="mt-3"><MyStoryConcepts /></div>
              </div>
            </section>

            <section id="studio-operations" className="scroll-mt-4 space-y-3">
              <div>
                <h2 className="font-display text-xl font-semibold">Production and media handover</h2>
                <p className="mt-1 text-sm text-muted">Use the DIT desk when your team is ready to register and verify camera-card copies.</p>
              </div>
              <details className="group rounded-2xl border border-line bg-surface">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold">
                  <span>Open DIT ingest desk</span>
                  <span aria-hidden="true" className="text-muted transition group-open:rotate-180">⌄</span>
                </summary>
                <div className="border-t border-line p-4 sm:p-5">
                  <p className="mb-4 text-sm text-muted">
                    Register source-card manifests, upload originals to OCI Primary, verify the Recovery copy and record operator sign-off. Access requires an active authorized Studio membership.
                  </p>
                  <DitAgentDesk actor={actor} />
                </div>
              </details>
            </section>

            <section id="studio-members" className="scroll-mt-4">
              <details className="group rounded-2xl border border-line bg-surface">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-semibold">
                  <span>Members and roles</span>
                  <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Read-only</span>
                </summary>
                <div className="border-t border-line p-4 sm:p-5">
                  <p className="mb-3 text-sm text-muted">The verified member roster is visible here. Invitations, role changes, suspensions and owner transfers are not enabled yet.</p>
                  <StudioMemberDesk />
                </div>
              </details>
            </section>

            <footer className="border-t border-line pt-4 text-xs text-muted">
              Studio data is restricted to authorized organization members. QC, Legal, rights clearance and Loop publication remain separate Bridge approval steps.
            </footer>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

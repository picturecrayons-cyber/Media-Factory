import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  const [ditOpen, setDitOpen] = useState(false);
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <main className="mx-auto max-w-7xl space-y-7 px-1 pb-16">
            <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
                <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{actor.organizationName || actor.displayName}</h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                  Your studio catalogue, submissions and verified production handover—together in one workspace.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Deliveries</Link>
                <Link to="/account" className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Account</Link>
              </div>
            </header>

            <section className="grid gap-3 sm:grid-cols-2" aria-label="Studio actions">
              <Link to="/submit-film" className="rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Finished film</p>
                <h2 className="mt-2 font-display text-xl font-semibold">Submit a film <span aria-hidden="true">→</span></h2>
                <p className="mt-1 text-sm text-muted">Create a title record for a completed production.</p>
              </Link>
              <Link to="/submit-concept" className="rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Story / concept</p>
                <h2 className="mt-2 font-display text-xl font-semibold">Submit a concept <span aria-hidden="true">→</span></h2>
                <p className="mt-1 text-sm text-muted">Use the separate concept curation workflow.</p>
              </Link>
            </section>

            <section id="studio-titles" className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Studio catalogue</p>
                <h2 className="mt-1 font-display text-2xl font-semibold">Finished films</h2>
                <p className="mt-1 text-sm text-muted">Only records authorized for this Studio organization are returned.</p>
              </div>
              <TitleList empty="No finished films are currently linked to this Studio organization." />
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <div className="mb-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Separate workflow</p>
                <h2 className="mt-1 font-display text-xl font-semibold">Story concepts</h2>
              </div>
              <MyStoryConcepts />
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-accent">Production operations</p>
                  <h2 className="mt-1 font-display text-xl font-semibold">DIT media handover</h2>
                  <p className="mt-1 text-sm text-muted">Camera-card manifests, independent Primary and Recovery verification, and operator sign-off.</p>
                </div>
                <button
                  type="button"
                  aria-expanded={ditOpen}
                  onClick={() => setDitOpen((open) => !open)}
                  className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent"
                >
                  {ditOpen ? "Hide DIT desk" : "Open DIT desk"}
                </button>
              </div>
              {ditOpen ? (
                <div className="mt-5 border-t border-line pt-5">
                  <DitAgentDesk actor={actor} />
                </div>
              ) : null}
            </section>

            <footer className="border-t border-line pt-5 text-xs text-muted">
              Studio access is organization-scoped. Member permissions, QC, Legal, rights and publishing decisions remain server-authorized.
            </footer>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

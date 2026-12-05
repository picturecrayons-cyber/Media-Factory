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
        <BridgeShell actor={actor} title="">
          <main className="mx-auto max-w-7xl space-y-7 px-1 pb-16">
            <header className="border-b border-line pb-5">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio</p>
              <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{actor.organizationName || actor.displayName}</h1>
              <p className="mt-2 text-sm text-muted">Manage your films, concepts and production handover.</p>
            </header>

            <section aria-label="Create a submission" className="grid gap-3 sm:grid-cols-2">
              <Link to="/submit-film" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finished film</p>
                <h2 className="mt-1 text-lg font-semibold">Add a film <span aria-hidden="true">→</span></h2>
                <p className="mt-1 text-sm text-muted">Upload the master, posters and title details.</p>
              </Link>
              <Link to="/submit-concept" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Story / concept</p>
                <h2 className="mt-1 text-lg font-semibold">Add a concept <span aria-hidden="true">→</span></h2>
                <p className="mt-1 text-sm text-muted">Submit a separate story for curation.</p>
              </Link>
            </section>

            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-xl font-semibold">Finished films</h2>
                <span className="text-xs text-muted">This studio</span>
              </div>
              <TitleList empty="No finished films are linked to this studio yet." />
            </section>

            <section className="space-y-3 border-t border-line pt-5">
              <MyStoryConcepts />
            </section>

            <section className="border-t border-line pt-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold">Media handover</h2>
                  <p className="mt-1 text-sm text-muted">Camera-card ingest and Primary / Recovery verification.</p>
                </div>
                <button
                  type="button"
                  aria-expanded={ditOpen}
                  onClick={() => setDitOpen((open) => !open)}
                  className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent"
                >
                  {ditOpen ? "Close" : "Open media handover"}
                </button>
              </div>
              {ditOpen ? <div className="mt-5"><DitAgentDesk actor={actor} /></div> : null}
            </section>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

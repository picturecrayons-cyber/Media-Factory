import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";

export const Route = createFileRoute("/creator")({ component: Creator });

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="">
          <main className="mx-auto max-w-7xl space-y-7 px-1 pb-16">
            <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator</p>
                <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your films</h1>
                <p className="mt-2 text-sm text-muted">Add a finished film, complete requested steps and track its review.</p>
              </div>
            </header>

            <section aria-label="Create a submission" className="grid gap-3 sm:grid-cols-2">
              <Link to="/submit-film" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finished film</p>
                <h2 className="mt-1 text-lg font-semibold">Add a film <span aria-hidden="true">→</span></h2>
                <p className="mt-1 text-sm text-muted">Upload the master, posters and required title details.</p>
              </Link>
              <Link to="/submit-concept" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Story / concept</p>
                <h2 className="mt-1 text-lg font-semibold">Add a concept <span aria-hidden="true">→</span></h2>
                <p className="mt-1 text-sm text-muted">Send a separate story for curation.</p>
              </Link>
            </section>

            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-xl font-semibold">Finished films</h2>
                <span className="text-xs text-muted">Your account</span>
              </div>
              <TitleList empty="No finished films yet. Use Add a film to start." />
            </section>

            <section className="space-y-3 border-t border-line pt-5">
              <MyStoryConcepts />
            </section>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

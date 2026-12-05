import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";

export const Route = createFileRoute("/creator")({ component: Creator });

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator workspace">
          <main className="mx-auto max-w-7xl space-y-7 px-1 pb-16">
            <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator workspace</p>
                <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your films. Your next step.</h1>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Manage your submissions, complete requested work and follow each title through Bridge review and authorized delivery.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Updates & deliveries</Link>
                <Link to="/account" className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Account</Link>
              </div>
            </header>

            <section id="my-titles" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p>
                  <h2 className="mt-1 font-display text-2xl font-semibold">My titles</h2>
                  <p className="mt-1 text-sm text-muted">Only titles returned for your authenticated Creator account appear here.</p>
                </div>
              </div>
              <TitleList empty="No titles are linked to this Creator account yet. Start a submission to add your first title." />
            </section>

            <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
              <div className="space-y-3 rounded-2xl border border-line bg-surface p-5 sm:p-6">
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Start a submission</p>
                <h2 className="font-display text-xl font-semibold">Add a title or concept</h2>
                <p className="text-sm leading-relaxed text-muted">
                  Finished films and story concepts follow separate workflows. Submitting does not approve rights, QC or publication.
                </p>
                <NewSubmissionPanel />
              </div>
              <div className="space-y-3 rounded-2xl border border-line bg-surface p-5 sm:p-6">
                <p className="text-xs font-semibold uppercase tracking-widest text-accent">Separate concept workflow</p>
                <h2 className="font-display text-xl font-semibold">My story concepts</h2>
                <p className="text-sm text-muted">Concept review is separate from finished-film QC, licensing and delivery.</p>
                <MyStoryConcepts />
              </div>
            </section>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
              <p>QC, Legal, rights clearance and Loop publication remain separate approval steps.</p>
              <Link to="/workspace" className="font-semibold text-accent hover:underline">Open title library →</Link>
            </footer>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

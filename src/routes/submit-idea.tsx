import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { OriginalIdeaForm } from "@/components/bridge/original-idea-form";

export const Route = createFileRoute("/submit-idea")({ component: SubmitOriginalIdea });

function SubmitOriginalIdea() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Original Idea submission">
          <main className="mx-auto max-w-3xl space-y-6">
            <header className="space-y-2">
              <Link to="/studio" className="text-sm text-accent hover:underline">← Studio Home</Link>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Distinct idea-only intake</p>
              <h1 className="font-display text-3xl font-semibold">Original Idea</h1>
              <p className="text-sm text-muted">Submit an original premise for internal curation without a completed film, screenplay, treatment or synopsis.</p>
            </header>
            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <OriginalIdeaForm />
            </section>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { StoryConceptPaywall } from "@/components/bridge/story-concept-paywall";

export const Route = createFileRoute("/submit-concept")({ component: SubmitConcept });

function SubmitConcept() {
  return (
    <RequireBridge allow="creator_studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Story / Concept submission">
          <main className="mx-auto max-w-3xl space-y-6">
            <header className="space-y-2">
              <Link to={actor.accountType === "studio" ? "/studio" : "/creator"} className="text-sm text-accent hover:underline">← Dashboard</Link>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Separate submission workflow</p>
              <h1 className="font-display text-3xl font-semibold">Story / Concept</h1>
              <p className="text-sm text-muted">Submit a concept for internal curation. This workflow is separate from finished-film licensing and does not publish to Loop or buyers automatically.</p>
            </header>
            <StoryConceptPaywall>
              <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
                <StoryConceptForm />
              </section>
            </StoryConceptPaywall>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

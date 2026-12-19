import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

export const Route = createFileRoute("/submit-concept")({ component: SubmitConcept });

function SubmitConcept() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Story / Concept submission">
          <main className="mx-auto max-w-3xl space-y-6">
            <header className="space-y-2">
              <Link to="/studio" className="text-sm text-accent hover:underline">← Studio Home</Link>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Separate submission workflow</p>
              <h1 className="font-display text-3xl font-semibold">Story / Concept</h1>
              <p className="text-sm text-muted">Send your project to the Crayons Network for internal review and curation. This submission creates a concept record only; it does not create a finished-film title, request rights approval or publish to Loop.</p>
            </header>
            {STORY_CONCEPT_ENABLED ? (
              <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
                <StoryConceptForm />
              </section>
            ) : (
              <section className="rounded-2xl border border-dashed border-line p-5">
                <p className="font-semibold">Network submission is temporarily unavailable</p>
                <p className="mt-1 text-sm text-muted">The Network submission service is not enabled in this environment. No record has been created. Contact the Bridge administrator to enable the tested submission workflow.</p>
              </section>
            )}
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

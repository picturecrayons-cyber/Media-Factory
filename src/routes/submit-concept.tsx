import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { hasPermission } from "@/lib/bridge/rbac";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

export const Route = createFileRoute("/submit-concept")({ component: SubmitConcept });

function SubmitConcept() {
  return (
    <RequireBridge>
      {(actor) => {
        const allowedAccount = !actor.internalRole &&
          (actor.accountType === "independent_creator" || actor.accountType === "studio");
        const canCreate = hasPermission(actor, "title.create");
        return (
          <BridgeShell actor={actor} title="Story / Concept submission">
            <main className="mx-auto max-w-3xl space-y-6">
              <header className="space-y-2">
                <Link to={actor.accountType === "studio" ? "/studio" : "/creator"} className="text-sm text-accent hover:underline">
                  ← Workspace Home
                </Link>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Separate submission workflow</p>
                <h1 className="font-display text-3xl font-semibold">Story / Concept</h1>
                <p className="text-sm text-muted">Submit a story or concept for internal curation. This workflow is separate from finished-film licensing and never publishes to Crayons Loop or buyers automatically.</p>
              </header>
              {!allowedAccount || !canCreate ? (
                <section role="alert" className="rounded-2xl border border-line p-5">
                  <p className="font-semibold">This submission is not available to this account</p>
                  <p className="mt-1 text-sm text-muted">Story / Concept submissions are limited to verified Creator and Studio accounts with title-creation permission. Internal review decisions use separate staff permissions.</p>
                </section>
              ) : STORY_CONCEPT_ENABLED ? (
                <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
                  <StoryConceptForm />
                </section>
              ) : (
                <section className="rounded-2xl border border-dashed border-line p-5">
                  <p className="font-semibold">Not enabled in this environment</p>
                  <p className="mt-1 text-sm text-muted">The Story / Concept service is present, but its release flag is currently off. Contact Bridge support; do not resubmit this concept as a finished film.</p>
                </section>
              )}
            </main>
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}

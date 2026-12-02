import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

export function NewSubmissionPanel() {
  const [showStoryConcept, setShowStoryConcept] = useState(false);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <article className="rounded-xl border border-line bg-surface p-4">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">Finished film</p>
        <h3 className="mt-2 font-display text-xl font-semibold">Submit a completed title</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Follow five guided steps. Review the information before creating your Bridge draft.
        </p>
        <ol className="mt-4 space-y-1 text-xs text-muted">
          <li>1. Title details</li>
          <li>2. Rights scope</li>
          <li>3. Authorization</li>
          <li>4. Buyer access</li>
          <li>5. Review & submit</li>
        </ol>
        <Link
          to="/submit-film"
          className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong"
        >
          Start finished-film submission →
        </Link>
        <p className="mt-2 text-xs text-muted">
          Submission creates a draft only. QC, Rights, Legal, licensing and publication are separate approvals.
        </p>
      </article>

      <article className="rounded-xl border border-line bg-surface p-4">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted">Separate workflow</p>
        <h3 className="mt-2 font-display text-xl font-semibold">Story / Concept</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          For an idea, script or project that is not yet a finished film. It enters a separate curation process.
        </p>
        {STORY_CONCEPT_ENABLED ? (
          <button
            type="button"
            className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-line-strong bg-surface px-5 text-sm font-semibold text-fg hover:bg-accent-soft"
            onClick={() => setShowStoryConcept((current) => !current)}
            aria-expanded={showStoryConcept}
          >
            {showStoryConcept ? "Close Story / Concept form" : "Start Story / Concept submission"}
          </button>
        ) : (
          <p className="mt-5 rounded-lg border border-dashed border-line p-3 text-xs text-muted">
            Story / Concept submission is currently disabled.
          </p>
        )}
        <p className="mt-2 text-xs text-muted">
          This does not create a finished-film title or publish anything to Crayons Loop.
        </p>
      </article>

      {showStoryConcept && STORY_CONCEPT_ENABLED ? (
        <section className="rounded-xl border border-line bg-surface p-4 sm:col-span-2">
          <h3 className="font-semibold">Story / Concept submission</h3>
          <p className="mt-1 text-sm text-muted">
            Complete the separate concept form for internal curation. It is not a finished-film submission.
          </p>
          <div className="mt-4">
            <StoryConceptForm />
          </div>
        </section>
      ) : null}
    </div>
  );
}

import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

export function NewSubmissionPanel() {
  const [showStoryConcept, setShowStoryConcept] = useState(false);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border border-line p-4">
        <h3 className="font-semibold">Finished Film</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Complete the guided, page-by-page submission. Review your details before creating the draft.
        </p>
        <Link
          to="/submit-film"
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong"
        >
          + Add a title
        </Link>
      </div>

      <div className="rounded-xl border border-line p-4">
        <h3 className="font-semibold">Story / Concept</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Submit a story concept separately from a finished-film title.
        </p>
        {STORY_CONCEPT_ENABLED ? (
          <button
            type="button"
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-line-strong bg-surface px-5 text-sm font-semibold text-fg hover:bg-accent-soft"
            onClick={() => setShowStoryConcept((current) => !current)}
          >
            {showStoryConcept ? "Close story form" : "Submit a story / concept"}
          </button>
        ) : (
          <p className="mt-4 text-xs text-muted">Story / Concept submissions are not enabled yet.</p>
        )}
      </div>

      {showStoryConcept && STORY_CONCEPT_ENABLED ? (
        <div className="rounded-xl border border-line p-4 sm:col-span-2">
          <h3 className="font-semibold">Story / Concept submission</h3>
          <p className="mt-1 text-xs text-muted">
            This enters the separate curation workflow and does not create a finished-film record.
          </p>
          <div className="mt-4">
            <StoryConceptForm />
          </div>
        </div>
      ) : null}
    </div>
  );
}

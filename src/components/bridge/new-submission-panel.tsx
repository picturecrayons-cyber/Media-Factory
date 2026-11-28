import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { Button } from "@/components/ui/button";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

export function NewSubmissionPanel() {
  const [showStoryConcept, setShowStoryConcept] = useState(false);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border border-line p-4">
        <h3 className="font-semibold">Finished Film</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Complete the guided, page-by-page submission. Save a draft before final submission.
        </p>
        <Button asChild className="mt-4 w-full rounded-full">
          <Link to="/submit-film">+ Add a title</Link>
        </Button>
      </div>

      <div className="rounded-xl border border-line p-4">
        <h3 className="font-semibold">Story / Concept</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Submit a story concept separately from a finished-film title.
        </p>
        {STORY_CONCEPT_ENABLED ? (
          <Button
            type="button"
            variant="outline"
            className="mt-4 w-full rounded-full"
            onClick={() => setShowStoryConcept((current) => !current)}
          >
            {showStoryConcept ? "Close story form" : "Submit a story / concept"}
          </Button>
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

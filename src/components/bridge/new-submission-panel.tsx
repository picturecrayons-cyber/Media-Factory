import { Link } from "@tanstack/react-router";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

/**
 * One shared submission catalogue for Independent Creators and Studios.
 * Server-side account, ownership, QC, Legal and publication gates remain authoritative.
 */
export function NewSubmissionPanel() {
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Link
          to="/submit-film"
          className="block rounded-xl border border-line bg-surface p-5 transition hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <p className="font-semibold">New Finished Film</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Submit a completed film through the secure title and rights workflow. Submission creates a draft; it does not approve QC, ownership, licensing or publication.
          </p>
        </Link>

        {STORY_CONCEPT_ENABLED ? (
          <Link
            to="/submit-concept"
            className="block rounded-xl border border-line bg-surface p-5 transition hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <p className="font-semibold">Story / Concept</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Submit a story or concept for its separate curation workflow. It is never treated as a finished film or published automatically.
            </p>
          </Link>
        ) : (
          <div aria-disabled="true" className="rounded-xl border border-dashed border-line p-5 opacity-70">
            <p className="font-semibold">Story / Concept</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Temporarily unavailable in this environment. The workflow remains disabled until its feature flag and schema are verified.
            </p>
          </div>
        )}
      </div>

      {STORY_CONCEPT_ENABLED ? (
        <div className="border-t border-line pt-4">
          <MyStoryConcepts />
        </div>
      ) : null}
    </div>
  );
}

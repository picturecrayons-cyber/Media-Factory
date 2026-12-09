import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

type SubmissionPath = "none" | "finished_film" | "story_concept";

export function NewSubmissionPanel() {
  const [path, setPath] = useState<SubmissionPath>("none");

  if (path === "none") {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setPath("finished_film")}
          className="rounded-xl border border-line bg-surface p-5 text-left transition hover:border-accent"
        >
          <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">Finished film workflow</span>
          <strong className="mt-2 block text-base">New Finished Film</strong>
          <p className="mt-1 text-sm leading-relaxed text-muted">Submit a completed film for rights and buyer review.</p>
          <span className="mt-4 inline-flex text-sm font-semibold text-accent">Start submission →</span>
        </button>

        {STORY_CONCEPT_ENABLED ? (
          <button
            type="button"
            onClick={() => setPath("story_concept")}
            className="rounded-xl border border-line bg-surface p-5 text-left transition hover:border-accent"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">Separate curation workflow</span>
            <strong className="mt-2 block text-base">Story / Concept</strong>
            <p className="mt-1 text-sm leading-relaxed text-muted">Submit a story or concept for separate curation.</p>
            <span className="mt-4 inline-flex text-sm font-semibold text-accent">Submit concept →</span>
          </button>
        ) : (
          <div aria-disabled="true" className="rounded-xl border border-dashed border-line p-5 opacity-70">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Separate curation workflow</span>
            <strong className="mt-2 block text-base">Story / Concept</strong>
            <p className="mt-1 text-sm leading-relaxed text-muted">This workflow is not enabled in the current environment.</p>
            <span className="mt-4 inline-flex text-xs font-semibold uppercase tracking-wider text-muted">Coming soon</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">Submission type</p>
        <button
          type="button"
          onClick={() => setPath("none")}
          className="text-xs text-muted underline-offset-2 hover:underline"
        >
          Back to submission choices
        </button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setPath("finished_film")}
          className="rounded-xl border border-line p-4 text-left transition hover:border-line-strong"
        >
          <p className="font-medium">New Finished Film</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">Submit a completed film for rights and buyer review.</p>
        </button>

        {STORY_CONCEPT_ENABLED ? (
          <button
            type="button"
            onClick={() => setPath("story_concept")}
            className="rounded-xl border border-line p-4 text-left transition hover:border-line-strong"
          >
            <p className="font-medium">Story / Concept</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">Submit a story or concept for separate curation.</p>
          </button>
        ) : (
          <div className="rounded-xl border border-dashed border-line p-4 text-left opacity-60">
            <p className="font-medium">Story / Concept</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">This workflow is not enabled in the current environment.</p>
          </div>
        )}
      </div>

      {path === "finished_film" && (
        <div className="mt-6 border-t border-line pt-6">
          <h2 className="text-sm font-semibold">Continue Finished Film submission</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Complete the structured title and rights intake first. The private Title Workspace then continues the same title record with asset uploads, legal evidence, technical delivery and QC. Submission does not itself approve QC, Legal, Rights or Loop publication.
          </p>
          <Link
            to="/submit-film"
            className="mt-4 inline-flex h-11 items-center justify-center rounded-full bg-accent px-6 text-sm font-semibold text-white transition hover:opacity-90"
          >
            Start Finished Film submission
          </Link>
        </div>
      )}

      {path === "story_concept" && STORY_CONCEPT_ENABLED && (
        <div className="mt-6 border-t border-line pt-6">
          <h2 className="text-sm font-semibold">Story / Concept</h2>
          <p className="mt-1 text-xs text-muted">
            Submit for separate curation. A concept is not a finished-film record and is not published to Loop automatically.
          </p>
          <div className="mt-4">
            <StoryConceptForm />
          </div>
        </div>
      )}
    </div>
  );
}

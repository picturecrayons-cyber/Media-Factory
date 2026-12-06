import { useState } from "react";
import { CreateTitleForm } from "@/components/bridge/title-desk";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

type SubmissionPath = "none" | "finished_film" | "story_concept";

export function NewSubmissionPanel({
  initialPath = "none",
  onClose,
}: {
  initialPath?: SubmissionPath;
  onClose?: () => void;
} = {}) {
  const [path, setPath] = useState<SubmissionPath>(initialPath);

  if (path === "none") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">Choose the type of submission. You can save your work and return later.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <button type="button" onClick={() => setPath("finished_film")}
            className="rounded-xl border border-line p-4 text-left transition hover:border-accent">
            <p className="font-semibold">Submit a finished film</p>
            <p className="mt-1 text-xs text-muted">For a completed film ready for media, QC and rights review.</p>
          </button>
          {STORY_CONCEPT_ENABLED ? (
            <button type="button" onClick={() => setPath("story_concept")}
              className="rounded-xl border border-line p-4 text-left transition hover:border-accent">
              <p className="font-semibold">Submit a Story / Concept</p>
              <p className="mt-1 text-xs text-muted">₹1,499 + 18% GST · ₹1,768.82 total · one-time payment before review.</p>
            </button>
          ) : (
            <div className="rounded-xl border border-dashed border-line p-4 opacity-70">
              <p className="font-semibold">Story / Concept submission</p>
              <p className="mt-1 text-xs text-muted">Temporarily unavailable.</p>
            </div>
          )}
        </div>
        <p className="text-xs text-muted">Already started? Open the film from My Films to continue.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">{path === "finished_film" ? "Finished film submission" : "Story / Concept submission"}</p>
          <p className="mt-1 text-xs text-muted">This workflow stays separate from the other submission type.</p>
        </div>
        <button type="button" onClick={() => (onClose ? onClose() : setPath("none"))} className="text-xs text-muted underline">Back</button>
      </div>
      {path === "finished_film" ? (
        <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Step 1 of 3 · Film details</p>
          <h2 className="mt-1 text-lg font-semibold">Create your film record</h2>
          <p className="mt-1 text-xs text-muted">Only the essential details are needed now. You can add the rest later.</p>
          <div className="mt-4"><CreateTitleForm concise /></div>
          <div className="mt-3 rounded-lg bg-bg p-3 text-xs text-muted">
            After creation, Bridge opens your film workspace. Add the master, poster and signed rights evidence there. Verified files are kept private until separately reviewed.
          </div>
        </div>
      ) : null}
      {path === "story_concept" && !STORY_CONCEPT_ENABLED ? (
        <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Story / Concept submission is temporarily unavailable.</p>
      ) : null}
      {path === "story_concept" && STORY_CONCEPT_ENABLED ? (
        <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Story / Concept</p>
          <p className="mt-1 text-xs text-muted">One-time submission fee ₹1,499 plus 18% GST (₹1,768.82 total). Review starts after payment is verified. This is not a finished-film title and does not publish automatically.</p>
          <div className="mt-4"><StoryConceptForm /></div>
        </div>
      ) : null}
    </div>
  );
}

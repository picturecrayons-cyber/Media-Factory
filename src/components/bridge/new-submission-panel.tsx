import { useState } from "react";
import { CreateTitleForm } from "@/components/bridge/title-desk";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

type SubmissionPath = "none" | "finished_film" | "story_concept";

export function NewSubmissionPanel() {
  const [path, setPath] = useState<SubmissionPath>("none");

  if (path === "none") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Already started? Open a film from My Films to continue.</p>
        <button type="button" onClick={() => setPath("finished_film")}
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-bg">
          + Add a film
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-sm font-semibold">What would you like to submit?</p><p className="mt-1 text-xs text-muted">Choose the correct route so the review process is clear.</p></div>
        <button type="button" onClick={() => setPath("none")} className="text-xs text-muted underline">Close</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => setPath("finished_film")}
          className={`rounded-xl border p-4 text-left ${path === "finished_film" ? "border-accent bg-accent/5" : "border-line"}`}>
          <p className="font-semibold">Finished film</p><p className="mt-1 text-xs text-muted">A completed film ready for media and rights review.</p>
        </button>
        {STORY_CONCEPT_ENABLED ? (
          <button type="button" onClick={() => setPath("story_concept")}
            className={`rounded-xl border p-4 text-left ${path === "story_concept" ? "border-accent bg-accent/5" : "border-line"}`}>
            <p className="font-semibold">Story / concept</p><p className="mt-1 text-xs text-muted">An idea or project seeking development interest.</p>
          </button>
        ) : (
          <div className="rounded-xl border border-dashed border-line p-4 opacity-70">
            <p className="font-semibold">Story / concept</p><p className="mt-1 text-xs text-muted">Not enabled yet.</p>
          </div>
        )}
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
      {path === "story_concept" && STORY_CONCEPT_ENABLED ? (
        <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Story / Concept</p>
          <p className="mt-1 text-xs text-muted">This submission is reviewed separately. It is not a finished-film title and does not publish automatically.</p>
          <div className="mt-4"><StoryConceptForm /></div>
        </div>
      ) : null}
    </div>
  );
}

import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { CreateTitleForm } from "@/components/bridge/title-desk";
import { StoryConceptForm } from "@/components/bridge/story-concept-form";
import { Button } from "@/components/ui/button";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

type SubmissionPath = "none" | "finished_film" | "story_concept";

export function NewSubmissionPanel() {
  const [path, setPath] = useState<SubmissionPath>("none");

  if (path === "none") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setPath("finished_film")}
            className="group rounded-xl border border-line bg-white p-5 text-left transition hover:border-accent hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-accent/10 text-lg font-semibold text-accent">＋</span>
            <span className="mt-3 block font-semibold">Finished Film</span>
            <span className="mt-1 block text-xs leading-relaxed text-muted">Free submission · QC → Rights → Licensing → Delivery</span>
            <span className="mt-4 block text-sm font-semibold text-accent">Start film submission →</span>
          </button>

          {STORY_CONCEPT_ENABLED ? (
            <button
              type="button"
              onClick={() => setPath("story_concept")}
              className="group rounded-xl border border-line bg-white p-5 text-left transition hover:border-accent hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-accent/10 text-lg font-semibold text-accent">✦</span>
              <span className="mt-3 block font-semibold">Story / Concept</span>
              <span className="mt-1 block text-xs leading-relaxed text-muted">Separate network submission · Admin curation → Buyers & investors</span>
              <span className="mt-4 block text-sm font-semibold text-accent">Submit a concept →</span>
            </button>
          ) : (
            <div className="rounded-xl border border-dashed border-line bg-surface p-5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-elevated text-lg">✦</span>
              <span className="mt-3 block font-semibold">Story / Concept</span>
              <span className="mt-1 block text-xs leading-relaxed text-muted">Temporarily unavailable until its feature and database gates are verified.</span>
              <span className="mt-4 block text-xs font-semibold text-muted">Not accepting submissions</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">New submission</p>
          <h3 className="mt-1 font-semibold">{path === "finished_film" ? "Finished Film" : "Story / Concept"}</h3>
        </div>
        <Button type="button" variant="outline" onClick={() => setPath("none")}>Back</Button>
      </div>

      {path === "finished_film" ? (
        <div className="mt-4 border-t border-line pt-4">
          <CreateTitleForm concise />
          <p className="mt-3 text-xs text-muted">
            Need the full metadata and rights workflow?{" "}
            <Link to="/submit-film" className="font-semibold text-accent underline underline-offset-2">Open detailed submission</Link>
          </p>
        </div>
      ) : STORY_CONCEPT_ENABLED ? (
        <div className="mt-4 border-t border-line pt-4">
          <p className="mb-3 text-xs text-muted">This enters separate admin curation. It does not create a finished-film title or publish to Loop.</p>
          <StoryConceptForm />
        </div>
      ) : null}
    </div>
  );
}

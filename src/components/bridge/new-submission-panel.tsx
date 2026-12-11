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
        <p className="text-sm font-semibold">Choose what you want to submit</p>
        <p className="mt-1 text-xs text-muted">Finished films and early-stage concepts follow separate review paths.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <button type="button" onClick={() => setPath("finished_film")} className="rounded-xl border border-line p-4 text-left transition hover:border-accent">
            <p className="font-medium">Finished Film</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">Create a draft title, then complete assets, QC and rights review.</p>
            <span className="mt-3 inline-flex text-xs font-semibold text-accent">Start finished-film record →</span>
          </button>
          <button type="button" onClick={() => setPath(STORY_CONCEPT_ENABLED ? "story_concept" : "finished_film")} disabled={!STORY_CONCEPT_ENABLED} className="rounded-xl border border-line p-4 text-left transition enabled:hover:border-accent disabled:cursor-not-allowed disabled:opacity-60">
            <p className="font-medium">Story / Concept</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{STORY_CONCEPT_ENABLED ? "Submit an idea for separate admin curation." : "Temporarily unavailable."}</p>
            <span className="mt-3 inline-flex text-xs font-semibold text-accent">{STORY_CONCEPT_ENABLED ? "Start concept submission →" : "Coming soon"}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">Choose submission type</p>
        <button
          type="button"
          onClick={() => setPath("none")}
          className="text-xs text-muted underline-offset-2 hover:underline"
        >
          Cancel
        </button>
      </div>

      {path !== "none" ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium">{path === "finished_film" ? "Finished Film" : "Story / Concept"}</p>
          <button type="button" onClick={() => setPath("none")} className="text-xs text-muted underline">Change submission type</button>
        </div>
      ) : null}

      {path === "finished_film" && (
        <div className="mt-6 border-t border-line pt-6">
          <h2 className="text-sm font-semibold">Add finished title</h2>
          <div className="mt-3">
            <CreateTitleForm concise />
          </div>
          <p className="mt-3 text-xs text-muted">
            Prefer the full rights-ready form?{" "}
            <Link to="/submit-film" className="underline underline-offset-2">
              Open detailed submission
            </Link>
          </p>
        </div>
      )}

      {path === "story_concept" && STORY_CONCEPT_ENABLED && (
        <div className="mt-6 border-t border-line pt-6">
          <h2 className="text-sm font-semibold">Story / Concept</h2>
          <p className="mt-1 text-xs text-muted">
            Submit for admin curation. Not published to Loop automatically.
          </p>
          <div className="mt-4">
            <StoryConceptForm />
          </div>
        </div>
      )}
    </div>
  );
}

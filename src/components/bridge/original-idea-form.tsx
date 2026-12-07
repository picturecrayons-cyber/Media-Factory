import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createOriginalIdeaSubmission } from "@/lib/bridge/story-concept-api";
import { ORIGINAL_IDEA_ENABLED } from "@/lib/bridge/story-concept";

export function OriginalIdeaForm() {
  const navigate = useNavigate();
  const [titleName, setTitleName] = useState("");
  const [ideaDescription, setIdeaDescription] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [authorityConfirmed, setAuthorityConfirmed] = useState(false);

  const mutation = useMutation({
    mutationFn: () => createOriginalIdeaSubmission({ data: {
      titleName, ideaDescription, language, authorityConfirmed: true,
    } }),
    onSuccess: (result) => {
      toast("Original Idea submitted to Bridge for review");
      void navigate({ to: "/title/$id", params: { id: result.titleId } });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Could not submit Original Idea"),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (ideaDescription.trim().length < 30) {
      toast("Describe the original idea in at least 30 characters");
      return;
    }
    mutation.mutate();
  }

  if (!ORIGINAL_IDEA_ENABLED) {
    return <div className="rounded-2xl border border-dashed border-line p-5">
      <p className="font-semibold">Original Idea intake is not enabled</p>
      <p className="mt-1 text-sm text-muted">The separate workflow remains unavailable until its feature flag and release checks are complete.</p>
    </div>;
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">
        Working title
        <input required maxLength={160} value={titleName} onChange={(event) => setTitleName(event.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" />
      </label>
      <label className="text-sm">
        Primary language
        <select value={language} onChange={(event) => setLanguage(event.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">
          {["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"].map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>
      <label className="text-sm sm:col-span-2">
        Original idea
        <textarea required minLength={30} maxLength={8000} rows={7} value={ideaDescription}
          onChange={(event) => setIdeaDescription(event.target.value)}
          placeholder="Describe the central idea, premise, or creative spark. A screenplay, treatment, logline or synopsis is not required."
          className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" />
      </label>
      <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm sm:col-span-2">
        <input required type="checkbox" checked={authorityConfirmed} onChange={(event) => setAuthorityConfirmed(event.target.checked)} className="mt-1" />
        <span>I confirm that I created this idea or am authorized to submit it, and that this submission does not knowingly disclose another party’s confidential material. This declaration does not establish copyright ownership or grant distribution rights.</span>
      </label>
      <div className="rounded-xl border border-line bg-elevated p-4 text-xs leading-relaxed text-muted sm:col-span-2">
        This is an idea-only intake. No completed film, screenplay, treatment or synopsis is required. Bridge records the verified submitter, submission time and audit event. It enters the existing internal curation queue and is not published to Loop or buyers.
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={mutation.isPending || !authorityConfirmed} className="w-full rounded-full sm:w-auto sm:px-8">
          {mutation.isPending ? "Submitting…" : "Submit Original Idea"}
        </Button>
      </div>
    </form>
  );
}

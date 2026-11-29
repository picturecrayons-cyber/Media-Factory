import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createStoryConceptSubmission } from "@/lib/bridge/story-concept-api";

const GENRES = ["Drama", "Thriller", "Comedy", "Romance", "Action", "Documentary", "Horror", "Family", "Crime", "Sci-Fi", "Period", "Other"];
const PLATFORMS = ["OTT", "Theatrical", "Broadcast", "Festival", "International", "Investor pitch"];

export function StoryConceptForm() {
  const navigate = useNavigate();
  const [titleName, setTitleName] = useState("");
  const [logline, setLogline] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [genre, setGenre] = useState<string[]>([]);
  const [targetPlatforms, setTargetPlatforms] = useState<string[]>([]);
  const [estimatedBudgetRange, setEstimatedBudgetRange] = useState("");
  const [treatmentUrl, setTreatmentUrl] = useState("");
  const [screenplayUrl, setScreenplayUrl] = useState("");

  const submit = useMutation({
    mutationFn: () => createStoryConceptSubmission({
      data: {
        titleName, logline, synopsis, language, genre, targetPlatforms,
        estimatedBudgetRange: estimatedBudgetRange || undefined,
        treatmentUrl: treatmentUrl || undefined,
        screenplayUrl: screenplayUrl || undefined,
      },
    }),
    onSuccess: ({ titleId }) => {
      toast("Story / Concept submitted for Super Admin curation.");
      void navigate({ to: "/title/$id", params: { id: titleId } });
    },
    onError: (error) => toast(error instanceof Error ? error.message : "Submission failed. Please retry."),
  });

  function toggle(value: string, values: string[], setValues: (next: string[]) => void) {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (logline.trim().length < 10) return toast("Logline must be at least 10 characters.");
    if (synopsis.trim().length < 40) return toast("Synopsis must be at least 40 characters.");
    submit.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Working title
        <input required maxLength={160} value={titleName} onChange={(e) => setTitleName(e.target.value)} disabled={submit.isPending}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" placeholder="Project title" />
      </label>
      <label className="text-sm sm:col-span-2">Logline
        <textarea required rows={2} maxLength={500} value={logline} onChange={(e) => setLogline(e.target.value)} disabled={submit.isPending}
          className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" placeholder="One or two sentences that sell the concept" />
      </label>
      <label className="text-sm sm:col-span-2">Synopsis
        <textarea required rows={5} maxLength={8000} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} disabled={submit.isPending}
          className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" placeholder="Full story synopsis" />
      </label>
      <label className="text-sm">Language
        <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={submit.isPending}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">
          {["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"].map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>
      <label className="text-sm">Estimated production budget (optional)
        <input value={estimatedBudgetRange} onChange={(e) => setEstimatedBudgetRange(e.target.value)} disabled={submit.isPending}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" placeholder="e.g. under ₹1 Cr / ₹1–3 Cr" />
      </label>
      <fieldset className="sm:col-span-2">
        <legend className="text-sm font-medium">Genre</legend>
        <div className="mt-2 flex flex-wrap gap-2">{GENRES.map((value) => (
          <label key={value} className="rounded-full border border-line px-3 py-1.5 text-sm">
            <input className="mr-2" type="checkbox" checked={genre.includes(value)} disabled={submit.isPending}
              onChange={() => toggle(value, genre, setGenre)} />{value}
          </label>
        ))}</div>
      </fieldset>
      <fieldset className="sm:col-span-2">
        <legend className="text-sm font-medium">Target platforms / outcome (optional)</legend>
        <div className="mt-2 flex flex-wrap gap-2">{PLATFORMS.map((value) => (
          <label key={value} className="rounded-full border border-line px-3 py-1.5 text-sm">
            <input className="mr-2" type="checkbox" checked={targetPlatforms.includes(value)} disabled={submit.isPending}
              onChange={() => toggle(value, targetPlatforms, setTargetPlatforms)} />{value}
          </label>
        ))}</div>
      </fieldset>
      <label className="text-sm sm:col-span-2">Treatment URL (optional)
        <input type="url" value={treatmentUrl} onChange={(e) => setTreatmentUrl(e.target.value)} disabled={submit.isPending}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" placeholder="https://…" />
      </label>
      <label className="text-sm sm:col-span-2">Screenplay URL (optional)
        <input type="url" value={screenplayUrl} onChange={(e) => setScreenplayUrl(e.target.value)} disabled={submit.isPending}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" placeholder="https://…" />
      </label>
      <div className="rounded-xl border border-line bg-elevated p-4 text-sm leading-relaxed text-muted sm:col-span-2">
        <p className="font-semibold text-fg">Free Original Productions Pitching Network</p>
        <p className="mt-1">Submitting a Story / Concept is free. Super Admin curates submissions before any buyer or investor introduction. Submission does not transfer ownership, grant adaptation or distribution rights, guarantee funding, or publish the project to Crayons Loop.</p>
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={submit.isPending || !titleName.trim() || !logline.trim() || !synopsis.trim()}
          className="w-full rounded-full sm:w-auto sm:px-8">
          {submit.isPending ? "Submitting…" : "Submit for curation"}
        </Button>
      </div>
    </form>
  );
}

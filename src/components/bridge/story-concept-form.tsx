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

  const mut = useMutation({
    mutationFn: () => createStoryConceptSubmission({ data: {
      titleName, logline, synopsis, language, genre, targetPlatforms,
      estimatedBudgetRange: estimatedBudgetRange || undefined,
      treatmentUrl: treatmentUrl || undefined,
      screenplayUrl: screenplayUrl || undefined,
    }}),
    onSuccess: () => {
      toast("Network submission draft saved. It has not been submitted for review or charged.");
      void navigate({ to: "/creator" });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not save concept draft"),
  });

  function toggle(value: string, list: string[], setList: (v: string[]) => void) {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (logline.trim().length < 10) return void toast("Logline must be at least 10 characters");
    if (synopsis.trim().length < 40) return void toast("Synopsis must be at least 40 characters");
    mut.mutate();
  }

  const inputClass = "mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3";
  const areaClass = "mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2";
  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Working title
        <input required value={titleName} onChange={(e) => setTitleName(e.target.value)} className={inputClass} maxLength={160} placeholder="Project title" />
      </label>
      <label className="text-sm sm:col-span-2">Logline
        <textarea required rows={2} maxLength={500} value={logline} onChange={(e) => setLogline(e.target.value)} className={areaClass} placeholder="One or two sentences that describe the concept" />
      </label>
      <label className="text-sm sm:col-span-2">Synopsis
        <textarea required rows={5} maxLength={8000} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} className={areaClass} placeholder="Story synopsis" />
      </label>
      <label className="text-sm">Language
        <select value={language} onChange={(e) => setLanguage(e.target.value)} className={inputClass}>
          {["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      <label className="text-sm">Estimated budget range
        <input value={estimatedBudgetRange} onChange={(e) => setEstimatedBudgetRange(e.target.value)} className={inputClass} placeholder="e.g. under 1 Cr / 1–3 Cr / 3–10 Cr" />
      </label>
      <div className="sm:col-span-2"><p className="text-sm font-medium">Genre</p><div className="mt-2 flex flex-wrap gap-2">
        {GENRES.map((g) => <label key={g} className="rounded-full border border-line px-3 py-1.5 text-sm"><input className="mr-2" type="checkbox" checked={genre.includes(g)} onChange={() => toggle(g, genre, setGenre)} />{g}</label>)}
      </div></div>
      <div className="sm:col-span-2"><p className="text-sm font-medium">Target platforms / outcome</p><div className="mt-2 flex flex-wrap gap-2">
        {PLATFORMS.map((p) => <label key={p} className="rounded-full border border-line px-3 py-1.5 text-sm"><input className="mr-2" type="checkbox" checked={targetPlatforms.includes(p)} onChange={() => toggle(p, targetPlatforms, setTargetPlatforms)} />{p}</label>)}
      </div></div>
      <label className="text-sm sm:col-span-2">Treatment URL (optional)
        <input type="url" value={treatmentUrl} onChange={(e) => setTreatmentUrl(e.target.value)} className={inputClass} placeholder="https://…" />
      </label>
      <label className="text-sm sm:col-span-2">Screenplay URL (optional)
        <input type="url" value={screenplayUrl} onChange={(e) => setScreenplayUrl(e.target.value)} className={inputClass} placeholder="https://…" />
      </label>
      <div className="rounded-xl border border-line bg-elevated p-4 text-xs leading-relaxed text-muted sm:col-span-2">
        This saves a private draft only. PDF upload, submission payment and final submission remain locked until their server-side verification is enabled. The submission fee is not certified, so no charge can be created. Draft creation does not grant rights, production approval or Loop publication.
      </div>
      <div className="sm:col-span-2"><Button type="submit" disabled={mut.isPending} className="w-full rounded-full sm:w-auto sm:px-8">{mut.isPending ? "Saving…" : "Save draft"}</Button></div>
    </form>
  );
}

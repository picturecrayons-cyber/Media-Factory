import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listPendingStoryConcepts, updateStoryConceptCuration } from "@/lib/bridge/story-concept-api";
import { hasPermission } from "@/lib/bridge/rbac";

export const Route = createFileRoute("/story-review")({ component: StoryReview });

function StoryReview() {
  return <RequireBridge allow="internal">{(actor) => {
    if (actor.internalRole !== "super_admin" && actor.internalRole !== "legal_reviewer") {
      return <BridgeShell actor={actor} title="Story / Concept review"><p className="rounded-xl border border-line p-4 text-sm">Super Admin review access required.</p></BridgeShell>;
    }
    return <BridgeShell actor={actor} title="Story / Concept review"><StoryReviewQueue /></BridgeShell>;
  }}</RequireBridge>;
}

function StoryReviewQueue() {
  const client = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["story-concept-review-queue"],
    queryFn: () => listPendingStoryConcepts(),
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: (input: { id: string; status: "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "INTRODUCED_TO_BUYERS"; adminNotes: string }) =>
      updateStoryConceptCuration({ data: input }),
    onSuccess: async (_, variables) => {
      toast.success("Story / Concept decision recorded");
      await client.invalidateQueries({ queryKey: ["story-concept-review-queue"] });
      await client.invalidateQueries({ queryKey: ["my-story-concepts"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Decision could not be saved"),
  });
  const rows = query.data?.concepts ?? [];
  return <main className="mx-auto max-w-5xl space-y-4 pb-16">
    <header className="rounded-2xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">Super Admin · Initial curation</p>
      <h2 className="mt-1 font-display text-2xl font-semibold">Paid Story / Concept submissions</h2>
      <p className="mt-2 text-sm text-muted">Only payment-verified Story / Concept records appear here. This queue is separate from finished-film QC, rights and title upload.</p>
      <p className="mt-2 text-xs text-muted">Approving a concept does not automatically contact buyers or investors. Use “Introduce to buyers / investors” only after the explicit curation decision.</p>
    </header>
    {query.isPending ? <p className="text-sm text-muted">Loading paid submissions…</p> : null}
    {query.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm text-muted">The review queue could not be loaded.</p> : null}
    {query.isSuccess && !rows.length ? <p className="rounded-xl border border-line p-5 text-sm text-muted">No paid Story / Concept submissions are waiting for review.</p> : null}
    {rows.map((item: any) => <article key={item.id} className="space-y-3 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-lg font-semibold">{item.titleName}</h3>
          <p className="mt-1 text-xs text-muted">{item.ownerOrganizationName || item.ownerDisplayName || item.ownerEmail || item.ownerUserId}</p>
          <p className="mt-1 text-xs text-muted">Paid · {item.curation_status.replaceAll("_", " ")}</p></div>
        <span className="rounded-full border border-line px-3 py-1 text-xs">Story / Concept</span>
      </div>
      <div><h4 className="text-sm font-semibold">Logline</h4><p className="mt-1 text-sm text-muted">{item.logline}</p></div>
      <details><summary className="cursor-pointer text-sm font-semibold">Read synopsis & details</summary><div className="mt-2 whitespace-pre-wrap text-sm text-muted">{item.synopsis}</div>
        <p className="mt-2 text-xs text-muted">Genres: {item.genre.join(", ") || "Not specified"} · Targets: {item.target_platforms.join(", ") || "Not specified"}</p>
        {item.estimated_budget_range ? <p className="text-xs text-muted">Budget: {item.estimated_budget_range}</p> : null}
        {item.treatment_url ? <a className="text-xs text-accent underline" href={item.treatment_url} target="_blank" rel="noreferrer">Treatment</a> : null}
        {item.screenplay_url ? <a className="ml-3 text-xs text-accent underline" href={item.screenplay_url} target="_blank" rel="noreferrer">Screenplay</a> : null}
      </details>
      <label className="block text-xs font-semibold text-muted">Decision note (required for approval, rejection or introduction)
        <textarea rows={3} maxLength={2000} value={notes[item.id] ?? ""} onChange={(e) => setNotes(old => ({...old,[item.id]:e.target.value}))} className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-fg" placeholder="Record the review outcome and next action…" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate({id:item.id,status:"UNDER_REVIEW",adminNotes:(notes[item.id] ?? "").trim()})} className="rounded-full border border-line px-4 py-2 text-xs font-semibold">Mark under review</button>
        <button type="button" disabled={mutation.isPending || (notes[item.id] ?? "").trim().length < 8} onClick={() => mutation.mutate({id:item.id,status:"APPROVED",adminNotes:notes[item.id].trim()})} className="rounded-full border border-line px-4 py-2 text-xs font-semibold">Approve concept</button>
        <button type="button" disabled={mutation.isPending || (notes[item.id] ?? "").trim().length < 8} onClick={() => mutation.mutate({id:item.id,status:"REJECTED",adminNotes:notes[item.id].trim()})} className="rounded-full border border-line px-4 py-2 text-xs font-semibold">Decline</button>
        <button type="button" disabled={mutation.isPending || item.curation_status !== "APPROVED" || (notes[item.id] ?? "").trim().length < 8} onClick={() => mutation.mutate({id:item.id,status:"INTRODUCED_TO_BUYERS",adminNotes:notes[item.id].trim()})} className="rounded-full bg-fg px-4 py-2 text-xs font-semibold text-bg">Introduce to buyers / investors</button>
      </div>
    </article>)}
  </main>;
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { classifyBridgeTitle, listUnclassifiedBridgeTitles } from "@/lib/bridge/classification-review";
import { Button } from "@/components/ui/button";
import { useState } from "react";

export function ClassificationReviewQueue() {
  const qc = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const q = useQuery({
    queryKey: ["bridge-classification-review"],
    queryFn: () => listUnclassifiedBridgeTitles(),
    retry: 1,
  });
  const mutation = useMutation({
    mutationFn: (input: { titleId: string; classification: "PRODUCTION" | "TEST" }) =>
      classifyBridgeTitle({ data: { ...input, reason: reasons[input.titleId] ?? "" } }),
    onSuccess: (result) => {
      toast.success(`${result.titleName} classified as ${result.classification}`);
      setReasons((current) => ({ ...current, [result.titleId]: "" }));
      void qc.invalidateQueries({ queryKey: ["bridge-classification-review"] });
      void qc.invalidateQueries({ queryKey: ["bridge-titles"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Classification failed"),
  });

  return (
    <section aria-labelledby="classification-review-title" className="overflow-hidden rounded-2xl border border-amber-500/30 bg-surface">
      <div className="border-b border-line px-4 py-4 sm:px-5">
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-500">Release safety gate</p>
        <h3 id="classification-review-title" className="mt-1 font-display text-xl font-semibold">Legacy title classification review</h3>
        <p className="mt-1 text-sm text-muted">Unclassified records remain visible to their owners but cannot enter buyer-facing catalogue or Loop publication until Super Admin review.</p>
      </div>
      {q.isPending ? <p className="px-5 py-5 text-sm text-muted">Checking unclassified records…</p> :
        q.isError ? <p role="alert" className="px-5 py-5 text-sm text-accent">Classification queue unavailable. Retry after the title service recovers.</p> :
        q.data.titles.length ? (
          <ul className="divide-y divide-line">
            {q.data.titles.map((title) => (
              <li key={title.id} className="space-y-3 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><p className="font-semibold">{title.name}</p><p className="text-xs text-muted">{title.owner_account_type} · {title.status} · {title.id}</p></div>
                  <span className="rounded-full border border-amber-500/30 px-3 py-1 text-xs text-amber-600">UNCLASSIFIED</span>
                </div>
                <label className="block text-xs font-semibold text-muted">Review reason
                  <input value={reasons[title.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [title.id]: event.target.value }))} minLength={5} maxLength={500} placeholder="Record the evidence checked and decision rationale" className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg" />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={mutation.isPending || (reasons[title.id] ?? "").trim().length < 5} onClick={() => mutation.mutate({ titleId: title.id, classification: "PRODUCTION" })}>Classify as Production</Button>
                  <Button type="button" size="sm" variant="outline" disabled={mutation.isPending || (reasons[title.id] ?? "").trim().length < 5} onClick={() => mutation.mutate({ titleId: title.id, classification: "TEST" })}>Classify as Test</Button>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="px-5 py-6 text-sm text-muted">No unclassified active titles are waiting for review.</p>}
    </section>
  );
}

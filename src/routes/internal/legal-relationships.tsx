import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { listLegalRelationshipReviewQueue, reviewTitleRelationship } from "@/lib/bridge/relationships";

export const Route = createFileRoute("/internal/legal-relationships")({ component: LegalRelationshipReview });

function LegalRelationshipReview() {
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const queue = useQuery({ queryKey: ["legal-relationship-review-queue"], queryFn: () => listLegalRelationshipReviewQueue() });
  const decision = useMutation({
    mutationFn: (input: { relationshipId: string; decision: "VERIFY" | "REJECT" }) =>
      reviewTitleRelationship({ data: { ...input, note: notes[input.relationshipId] ?? "" } }),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ["legal-relationship-review-queue"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Review action failed"),
  });

  return (
    <RequireBridge allow="internal">
      {(actor) => (
        <BridgeShell actor={actor} title="Legal relationship review">
          {actor.internalRole !== "legal_reviewer" ? (
            <p role="alert" className="rounded-xl border border-line bg-surface p-5 text-sm">Legal Reviewer role required. Super Admin and Internal Admin cannot substitute for an independent Legal Reviewer decision.</p>
          ) : (
            <section className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Pending relationship claims</h2>
                  <p className="mt-1 text-sm text-muted">Verify documentary evidence and authority independently. Claim submission never grants rights.</p>
                </div>
                <Button type="button" variant="outline" disabled={queue.isFetching} onClick={() => void queue.refetch()}>Refresh</Button>
              </div>
              {error ? <p role="alert" className="mt-4 text-sm text-muted">{error}</p> : null}
              {queue.isPending ? <p className="mt-4 text-sm text-muted">Loading review queue…</p> : null}
              {queue.isError ? <p role="alert" className="mt-4 text-sm text-muted">Could not load the Legal Reviewer queue.</p> : null}
              {queue.data?.queue.length === 0 ? <p className="mt-4 text-sm text-muted">No relationship claims are waiting for review.</p> : null}
              <ul className="mt-4 divide-y divide-line">
                {queue.data?.queue.map((item) => (
                  <li key={item.id} className="py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{item.title_name}</p>
                        <p className="mt-1 text-xs text-muted">{item.title_id} · {item.relationship_type.replaceAll("_", " ")}</p>
                        <p className="mt-1 text-sm">{item.party_legal_name}</p>
                        <p className="mt-1 text-xs text-muted">Claimed by {item.claimed_by} · Evidence refs: {item.evidence_document_ids.length}</p>
                        {item.agreement_reference ? <p className="mt-1 text-xs text-muted">Agreement: {item.agreement_reference}</p> : null}
                      </div>
                      <span className="rounded-full border border-line px-2 py-1 text-xs">UNDER LEGAL REVIEW</span>
                    </div>
                    <label className="mt-3 block text-sm font-medium">Review findings
                      <textarea required minLength={8} maxLength={2000} value={notes[item.id] ?? ""} onChange={(e) => setNotes((current) => ({ ...current, [item.id]: e.target.value }))} className="mt-1 min-h-20 w-full rounded-lg border border-line bg-bg p-3" placeholder="Record evidence checked, authority basis, and reason for decision" />
                    </label>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button type="button" disabled={decision.isPending || (notes[item.id] ?? "").trim().length < 8} onClick={() => decision.mutate({ relationshipId: item.id, decision: "VERIFY" })}>Verify relationship</Button>
                      <Button type="button" variant="outline" disabled={decision.isPending || (notes[item.id] ?? "").trim().length < 8} onClick={() => decision.mutate({ relationshipId: item.id, decision: "REJECT" })}>Reject claim</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

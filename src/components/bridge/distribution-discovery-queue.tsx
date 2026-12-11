import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listDistributionInterestQueue, updateDistributionInterestRequest } from "@/lib/bridge/distribution-discovery";

type QueueStatus = "SUBMITTED" | "UNDER_REVIEW" | "NEEDS_INFORMATION" | "DISCUSSION" | "DECLINED" | "CLOSED";
type QueueRow = {
  id: string; title_id: string; title_name: string; owner_name: string; owner_email: string;
  owner_account_type: string; target_platform: string; territories: string[]; languages: string[];
  exploitation_types: string[]; owner_notes: string; status: QueueStatus;
  owner_response: string | null; reviewer_note: string | null; created_at: string;
};

const decisions: Array<{ label: string; status: QueueStatus }> = [
  { label: "Start review", status: "UNDER_REVIEW" },
  { label: "Request information", status: "NEEDS_INFORMATION" },
  { label: "Open discussion", status: "DISCUSSION" },
  { label: "Decline", status: "DECLINED" },
  { label: "Close", status: "CLOSED" },
];

export function DistributionDiscoveryQueue() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["distribution-discovery-queue"], queryFn: () => listDistributionInterestQueue() });
  const [ownerResponses, setOwnerResponses] = useState<Record<string, string>>({});
  const [reviewerNotes, setReviewerNotes] = useState<Record<string, string>>({});
  const update = useMutation({
    mutationFn: (input: { request: QueueRow; status: QueueStatus }) => updateDistributionInterestRequest({
      data: {
        requestId: input.request.id,
        expectedStatus: input.request.status,
        status: input.status,
        ownerResponse: (ownerResponses[input.request.id] ?? "").trim() || undefined,
        reviewerNote: (reviewerNotes[input.request.id] ?? "").trim() || undefined,
      },
    }),
    onSuccess: async () => {
      toast.success("Distributor discovery request updated");
      await client.invalidateQueries({ queryKey: ["distribution-discovery-queue"] });
      await client.invalidateQueries({ queryKey: ["my-distribution-discovery"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not update request"),
  });
  const rows = (query.data?.requests ?? []) as QueueRow[];

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold">Distributor Discovery Queue</h2>
        <p className="text-sm text-muted">Review matching requests. This queue does not approve rights, issue licenses or publish titles.</p>
      </div>
      {query.isPending ? <p className="text-sm text-muted">Loading discovery queue…</p> : null}
      {query.isError ? <p role="alert" className="text-sm text-muted">Discovery queue unavailable. Refresh to retry.</p> : null}
      {!query.isPending && !query.isError && !rows.length ? <p className="rounded-xl border border-line p-4 text-sm text-muted">No discovery requests are waiting.</p> : null}
      <div className="space-y-3">
        {rows.map((request) => (
          <article key={request.id} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">{request.title_name}</h3>
                <p className="text-xs text-muted">{request.owner_name} · {request.owner_email} · {request.owner_account_type.replaceAll("_", " ")}</p>
              </div>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{request.status.replaceAll("_", " ")}</span>
            </div>
            <p className="mt-3 text-sm">{request.target_platform}</p>
            <p className="mt-1 text-xs text-muted">Territories: {request.territories.join(", ")} · Languages: {request.languages.join(", ")} · Exploitation: {request.exploitation_types.join(", ")}</p>
            {request.owner_notes ? <p className="mt-2 text-sm text-muted">{request.owner_notes}</p> : null}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="space-y-1 text-xs"><span className="text-muted">Owner-facing response</span><textarea rows={2} maxLength={2000} value={ownerResponses[request.id] ?? request.owner_response ?? ""} onChange={(event) => setOwnerResponses((prior) => ({ ...prior, [request.id]: event.target.value }))} className="w-full rounded-lg border border-line bg-bg px-3 py-2" /></label>
              <label className="space-y-1 text-xs"><span className="text-muted">Internal reviewer note</span><textarea rows={2} maxLength={2000} value={reviewerNotes[request.id] ?? request.reviewer_note ?? ""} onChange={(event) => setReviewerNotes((prior) => ({ ...prior, [request.id]: event.target.value }))} className="w-full rounded-lg border border-line bg-bg px-3 py-2" /></label>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {decisions.filter((item) => {
                const allowed: Record<QueueStatus, QueueStatus[]> = {
                  SUBMITTED: ["UNDER_REVIEW", "NEEDS_INFORMATION", "DECLINED", "CLOSED"],
                  UNDER_REVIEW: ["NEEDS_INFORMATION", "DISCUSSION", "DECLINED", "CLOSED"],
                  NEEDS_INFORMATION: ["UNDER_REVIEW", "DISCUSSION", "CLOSED"],
                  DISCUSSION: ["NEEDS_INFORMATION", "CLOSED"],
                  DECLINED: [], CLOSED: [],
                };
                return allowed[request.status].includes(item.status);
              }).map((item) => (
                <Button key={item.status} size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ request, status: item.status })}>{item.label}</Button>
              ))}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

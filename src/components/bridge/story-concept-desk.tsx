import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  listNetworkCurationQueue,
  updateNetworkSubmissionStatus,
  type NetworkSubmissionStatus,
} from "@/lib/bridge/network-submissions";

const LABEL: Record<string, string> = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  ACTION_REQUIRED: "Action required",
  RESUBMITTED: "Resubmitted",
  ACCEPTED_FOR_CONSIDERATION: "Accepted for consideration",
  NOT_SELECTED: "Not selected",
};

export function StoryConceptDesk() {
  const qc = useQueryClient();
  const [reason, setReason] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["admin-network-submissions"],
    queryFn: () => listNetworkCurationQueue(),
  });
  const update = useMutation({
    mutationFn: (input: { submissionId: string; status: NetworkSubmissionStatus; reason?: string }) =>
      updateNetworkSubmissionStatus({ data: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-network-submissions"] });
    },
  });

  if (query.isLoading) return <p className="text-sm text-muted">Loading Network submissions…</p>;
  if (query.isError) {
    return <div role="alert" className="rounded-2xl border border-line bg-surface p-6 text-sm">
      Unable to load Network submissions. Confirm the Preview migration and Super Admin access.
    </div>;
  }

  const submissions = query.data?.submissions ?? [];
  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-2xl font-semibold">Network · Story & Concept Submissions</h3>
        <p className="mt-1 text-sm text-muted">
          Review private submissions and record audited decisions. Acceptance is for development consideration only;
          it does not grant rights, approve production, accept a buyer deal or publish to Loop.
        </p>
      </div>
      {!submissions.length ? (
        <div className="rounded-2xl border border-dashed border-line p-6 text-sm text-muted">
          No paid and verified submissions are ready for curation.
        </div>
      ) : submissions.map((item) => (
        <article key={item.id} className="space-y-3 rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4 className="font-semibold">{item.title_name}</h4>
              <p className="mt-1 text-xs text-muted">
                {LABEL[item.network_submission_status] ?? item.network_submission_status}
                {item.submission_reference ? " · " + item.submission_reference : ""}
              </p>
            </div>
            <span className="text-xs text-muted">
              {item.payment_verified_at ? "Payment verified" : "Payment not verified"}
            </span>
          </div>
          <label className="block text-xs text-muted">
            Reviewer note / reason
            <textarea
              value={reason[item.id] ?? ""}
              onChange={(event) => setReason((current) => ({ ...current, [item.id]: event.target.value }))}
              rows={2}
              maxLength={2000}
              className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2 text-sm text-fg"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {item.network_submission_status === "SUBMITTED" ? (
              <Button size="sm" disabled={update.isPending} onClick={() => update.mutate({ submissionId: item.id, status: "UNDER_REVIEW" })}>Start review</Button>
            ) : null}
            {["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"].includes(item.network_submission_status) ? (
              <>
                <Button size="sm" variant="outline" disabled={update.isPending || !(reason[item.id] ?? "").trim()} onClick={() => update.mutate({ submissionId: item.id, status: "ACTION_REQUIRED", reason: reason[item.id] })}>Request changes</Button>
                <Button size="sm" disabled={update.isPending} onClick={() => update.mutate({ submissionId: item.id, status: "ACCEPTED_FOR_CONSIDERATION" })}>Accept for consideration</Button>
                <Button size="sm" variant="outline" disabled={update.isPending || !(reason[item.id] ?? "").trim()} onClick={() => update.mutate({ submissionId: item.id, status: "NOT_SELECTED", reason: reason[item.id] })}>Not selected</Button>
              </>
            ) : null}
          </div>
          {update.isError ? <p role="alert" className="text-xs text-accent">{String(update.error)}</p> : null}
        </article>
      ))}
    </section>
  );
}

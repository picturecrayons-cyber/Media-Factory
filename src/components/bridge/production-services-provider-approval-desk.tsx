import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BridgeActor } from "@/lib/bridge/session";
import {
  getProductionServicesProviderApprovalQueue,
  reviewProductionServicesProviderApproval,
} from "@/lib/bridge/production-services";

type ApprovalRow = {
  organization_id: string;
  legal_name: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
  requested_by: string;
  requested_at: string | Date;
  reviewed_by: string | null;
  reviewed_at: string | Date | null;
  review_reason: string | null;
};

export function ProductionServicesProviderApprovalDesk({ actor }: { actor: BridgeActor }) {
  const client = useQueryClient();
  const [reason, setReason] = useState("Provider verification completed by Crayons Bridge.");
  const [notice, setNotice] = useState("");
  const queue = useQuery({
    queryKey: ["bridge-production-services-provider-approval-queue"],
    queryFn: () => getProductionServicesProviderApprovalQueue(),
    enabled: actor.internalRole === "super_admin",
    retry: 1,
  });
  const review = useMutation({
    mutationFn: ({ organizationId, decision }: { organizationId: string; decision: "APPROVED" | "REJECTED" | "SUSPENDED" }) =>
      reviewProductionServicesProviderApproval({ data: { organizationId, decision, reason: reason.trim() } }),
    onSuccess: async (result) => {
      setNotice(`Provider ${result.organizationId}: ${result.status}`);
      await client.invalidateQueries({ queryKey: ["bridge-production-services-provider-approval-queue"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Provider approval update failed."),
  });
  const rows = (queue.data ?? []) as ApprovalRow[];
  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-line bg-surface p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Crayons Bridge · Super Admin</p>
        <h2 className="mt-1 text-lg font-semibold">Production Services provider approvals</h2>
        <p className="mt-1 text-sm text-muted">Only active Studio organisations can be approved. Approval enables public listings and new bookings; suspension blocks both. Every decision is audit logged.</p>
        <label className="mt-4 block text-sm font-medium" htmlFor="provider-approval-reason">Decision reason</label>
        <textarea id="provider-approval-reason" className="mt-1 min-h-20 w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm"
          value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} />
        {notice ? <p role="status" className="mt-3 text-sm">{notice}</p> : null}
      </section>
      <section className="rounded-xl border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-semibold">Provider organisations</h3>
          <button type="button" className="text-sm underline" onClick={() => void queue.refetch()}>Refresh</button>
        </div>
        {queue.isPending ? <p className="mt-3 text-sm text-muted">Loading provider approvals…</p> : null}
        {queue.isError ? <p role="alert" className="mt-3 text-sm text-muted">Could not load provider approvals. Confirm your Super Admin session and migration status.</p> : null}
        {!queue.isPending && !queue.isError && rows.length === 0 ? <p className="mt-3 text-sm text-muted">No provider approval requests have been submitted.</p> : null}
        <div className="mt-3 divide-y divide-line">
          {rows.map((row) => (
            <article key={row.organization_id} className="py-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="font-semibold">{row.legal_name}</h4>
                  <p className="mt-1 break-all text-xs text-muted">{row.organization_id}</p>
                  <p className="mt-1 text-sm">Status: <strong>{row.status}</strong></p>
                  <p className="text-xs text-muted">Requested by {row.requested_by} · {new Date(row.requested_at).toLocaleString()}</p>
                  {row.review_reason ? <p className="mt-1 text-sm text-muted">Last review: {row.review_reason}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {row.status !== "APPROVED" ? <button type="button" disabled={review.isPending || !reason.trim()}
                    className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-fg disabled:opacity-50"
                    onClick={() => review.mutate({ organizationId: row.organization_id, decision: "APPROVED" })}>Approve</button> : null}
                  {row.status !== "REJECTED" ? <button type="button" disabled={review.isPending || !reason.trim()}
                    className="rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50"
                    onClick={() => review.mutate({ organizationId: row.organization_id, decision: "REJECTED" })}>Reject</button> : null}
                  {row.status !== "SUSPENDED" ? <button type="button" disabled={review.isPending || !reason.trim()}
                    className="rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50"
                    onClick={() => review.mutate({ organizationId: row.organization_id, decision: "SUSPENDED" })}>Suspend</button> : null}
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

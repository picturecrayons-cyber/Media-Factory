import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";
import { isObviousTestTitle } from "@/lib/bridge/test-title";
import { canManageDeliveryJobs, canViewOwnDeliveryStatus, hasPermission, workspaceHome } from "@/lib/bridge/rbac";
import type { Actor } from "@/lib/bridge/rbac";
import { VENDOR_JOB_TYPES, type VendorJobType } from "@/lib/delivery/vendor-jobs";
import {
  approveBridgeDeliveryJob,
  assignBridgeDeliveryJob,
  completeBridgeDeliveryJob,
  listBridgeDeliveryJobs,
  requestBridgeDeliveryJob,
} from "@/lib/bridge/delivery-jobs";

export const Route = createFileRoute("/deliveries")({ component: Deliveries });

const LABELS: Record<VendorJobType, string> = {
  dubbing: "Dubbing request",
  loudness_check: "Loudness check (not a Dolby encode)",
  imf_request: "IMF package request",
  dcp_request: "DCP package request",
  human_qc: "Human QC",
};

/** Test/internal and archived titles never clutter Deliveries — real
 * films only. Records are hidden here, not deleted; Library cleanup in
 * Super Admin owns archive/permanent deletion. */
function visibleDeliveryTitles<T extends { name: string; archivedAt?: string | null }>(titles: T[]): T[] {
  return titles.filter((t) => !t.archivedAt && !isObviousTestTitle(t.name));
}

function Deliveries() {
  return (
    <RequireBridge>
      {(actor) => {
        // Buyer, Investor and non-delivery internal roles have no delivery
        // surface. Send them to their own home instead of showing internal
        // operations controls.
        if (!canViewOwnDeliveryStatus(actor)) return <Navigate to={workspaceHome(actor)} />;
        const internal = canManageDeliveryJobs(actor);
        return (
          <BridgeShell actor={actor} title={internal ? "Deliveries" : "Delivery status"}>
            <VendorJobs actor={actor} />
            <DeliveryList internal={internal} actor={actor} />
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}

const PLAIN_STATUS: Record<string, string> = {
  requested: "With the Bridge team",
  in_progress: "In progress",
  completed: "Ready for final check",
  approved: "Done",
  failed: "Needs attention",
};

const PLAIN_NEXT: Record<string, string> = {
  requested: "Bridge will arrange this work. Nothing is needed from you.",
  in_progress: "Work is under way. We will update you here.",
  completed: "Bridge is doing a final check.",
  approved: "This step is complete.",
  failed: "Bridge will follow up with you.",
};

function VendorJobs({ actor }: { actor: Actor }) {
  const queryClient = useQueryClient();
  const canManage = canManageDeliveryJobs(actor);
  const canRequest = canManage;
  const canApprove = hasPermission(actor, "loop.publish");
  const [type, setType] = useState<VendorJobType>("human_qc");
  const [titleId, setTitleId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const jobsQuery = useQuery({
    queryKey: ["bridge-delivery-jobs", actor.userId],
    queryFn: () => listBridgeDeliveryJobs(),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["bridge-delivery-jobs", actor.userId] });
  const request = useMutation({
    mutationFn: (data: { titleId: string; type: VendorJobType; note?: string }) =>
      requestBridgeDeliveryJob({ data }),
    onSuccess: async () => { setTitleId(""); setNote(""); setError(""); await refresh(); },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Delivery request failed"),
  });
  const jobs = (jobsQuery.data?.jobs ?? []).filter((job: { titleName?: string }) => !job.titleName || !isObviousTestTitle(job.titleName));
  const titlesQuery = useQuery({
    queryKey: ["bridge-titles", actor.userId],
    queryFn: () => listTitles(),
    enabled: canManage,
  });
  const titles = visibleDeliveryTitles(titlesQuery.data?.titles ?? []);

  return (
    <section className="mb-6 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <h2 className="font-display text-xl font-semibold">{canManage ? "Delivery work" : "Your delivery updates"}</h2>
      <p className="mt-1 text-sm text-muted">
        {canManage
          ? "Arrange delivery work for a film and track it to sign-off."
          : "Progress on delivery work for your films. The Bridge team arranges this work for you."}
      </p>
      {canRequest ? (
        <div className="mt-4 grid gap-2 md:grid-cols-[180px_minmax(180px,1fr)_minmax(200px,1.5fr)_auto]">
          <label className="space-y-1 text-xs text-muted">
            <span>Work type</span>
            <select
              id="vendor-job-type"
              name="workType"
              className="w-full rounded-lg border border-line bg-transparent px-3 py-2 text-sm text-fg"
              value={type}
              onChange={(e) => setType(e.target.value as VendorJobType)}
            >
              {VENDOR_JOB_TYPES.map((jobType) => (
                <option key={jobType} value={jobType}>{LABELS[jobType]}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>Film</span>
            <select
              id="vendor-job-title"
              name="titleId"
              aria-label="Film"
              className="w-full rounded-lg border border-line bg-transparent px-3 py-2 text-sm text-fg"
              value={titleId}
              onChange={(e) => setTitleId(e.target.value)}
            >
              <option value="">Choose a film</option>
              {titles.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>Instructions</span>
            <input
              name="deliveryNote"
              className="w-full rounded-lg border border-line bg-transparent px-3 py-2 text-sm text-fg"
              placeholder="Optional delivery instructions"
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button type="button" className="self-end rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50"
            disabled={request.isPending || !titleId.trim()} onClick={() => request.mutate({ titleId: titleId.trim(), type, note: note.trim() })}>
            {request.isPending ? "Saving…" : "Request"}
          </button>
        </div>
) : null}
      {error ? <p className="mt-3 text-sm text-red-600" role="alert">{error}</p> : null}
      {jobsQuery.isError ? <p className="mt-3 text-sm text-red-600" role="alert">Delivery records could not be loaded.</p> : null}
      {jobsQuery.isPending ? <p className="mt-4 text-sm text-muted">Loading delivery updates…</p> : (
        <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
          {jobs.map((job: {
            id: string; type: string; state: string; titleId: string; titleName?: string; note: string;
            assignedVendor: string | null; receiptUrl: string | null; signedOff: boolean;
            createdAt: string;
          }) => (
            <li key={job.id} className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">{LABELS[job.type as VendorJobType] ?? job.type} · {job.titleName ?? "Your film"}</p>
                  {canManage ? (
                    <p className="mt-1 text-xs text-muted">{job.note || "No additional instructions"} · {new Date(job.createdAt).toLocaleString()}</p>
                  ) : (
                    <p className="mt-1 text-xs text-muted">{PLAIN_NEXT[job.state] ?? "Bridge will update you here."}</p>
                  )}
                  {canManage && job.assignedVendor ? <p className="mt-1 text-xs text-muted">Vendor: {job.assignedVendor}</p> : null}
                </div>
                <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">
                  {canManage
                    ? `${job.state.replaceAll("_", " ").toUpperCase()}${job.signedOff ? " · SIGNED OFF" : ""}`
                    : PLAIN_STATUS[job.state] ?? "In progress"}
                </span>
              </div>
              {canManage && job.receiptUrl ? <a href={job.receiptUrl} target="_blank" rel="noreferrer" className="text-xs text-accent underline">Open delivery receipt</a> : null}
              {(canManage && job.state === "requested") || (canManage && job.state === "in_progress") || (canApprove && job.state === "completed") ? (
                <DeliveryJobActions job={job} canManage={canManage} canApprove={canApprove} onUpdated={refresh} />
              ) : null}
            </li>
          ))}
          {!jobs.length ? <li className="p-4 text-sm text-muted">{canManage ? "No delivery work yet." : "No delivery work has started for your films yet."}</li> : null}
        </ul>
      )}
    </section>
  );
}

function DeliveryJobActions({
  job, canManage, canApprove, onUpdated,
}: {
  job: { id: string; state: string };
  canManage: boolean;
  canApprove: boolean;
  onUpdated: () => Promise<unknown>;
}) {
  const [vendor, setVendor] = useState("");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [note, setNote] = useState("Delivery receipt and technical evidence reviewed");
  const [error, setError] = useState("");
  const assign = useMutation({
    mutationFn: () => assignBridgeDeliveryJob({ data: { jobId: job.id, vendor } }),
    onSuccess: async () => { setError(""); await onUpdated(); },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Assignment failed"),
  });
  const complete = useMutation({
    mutationFn: () => completeBridgeDeliveryJob({ data: { jobId: job.id, receiptUrl } }),
    onSuccess: async () => { setError(""); await onUpdated(); },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Completion failed"),
  });
  const approve = useMutation({
    mutationFn: () => approveBridgeDeliveryJob({ data: { jobId: job.id, note } }),
    onSuccess: async () => { setError(""); await onUpdated(); },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Approval failed"),
  });
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg bg-fg/5 p-3">
      {canManage && job.state === "requested" ? <>
        <label className="min-w-[180px] flex-1 space-y-1 text-xs text-muted">
          <span>Assign vendor</span>
          <input className="w-full rounded border border-line bg-transparent px-2 py-1.5 text-sm text-fg" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor / service provider" />
        </label>
        <button type="button" disabled={assign.isPending || vendor.trim().length < 2} onClick={() => assign.mutate()} className="rounded border border-line px-3 py-2 text-xs disabled:opacity-50">Assign</button>
      </> : null}
      {canManage && job.state === "in_progress" ? <>
        <label className="min-w-[220px] flex-1 space-y-1 text-xs text-muted">
          <span>HTTPS delivery receipt URL</span>
          <input className="w-full rounded border border-line bg-transparent px-2 py-1.5 text-sm text-fg" value={receiptUrl} onChange={(e) => setReceiptUrl(e.target.value)} placeholder="https://…" />
        </label>
        <button type="button" disabled={complete.isPending || !receiptUrl.startsWith("https://")} onClick={() => complete.mutate()} className="rounded border border-line px-3 py-2 text-xs disabled:opacity-50">Mark completed</button>
      </> : null}
      {canApprove && job.state === "completed" ? <>
        <label className="min-w-[220px] flex-1 space-y-1 text-xs text-muted">
          <span>Sign-off note</span>
          <input className="w-full rounded border border-line bg-transparent px-2 py-1.5 text-sm text-fg" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        </label>
        <button type="button" disabled={approve.isPending || note.trim().length < 8} onClick={() => approve.mutate()} className="rounded border border-line px-3 py-2 text-xs disabled:opacity-50">Super Admin sign-off</button>
      </> : null}
      {error ? <p role="alert" className="w-full text-xs text-red-600">{error}</p> : null}
    </div>
  );
}

function DeliveryList({ internal, actor }: { internal: boolean; actor: Actor }) {
  const q = useQuery({ queryKey: ["bridge-titles", actor.userId], queryFn: () => listTitles() });
  const titles = visibleDeliveryTitles(q.data?.titles ?? []);
  if (q.isError) return <p role="alert">Delivery data is unavailable. Refresh to retry.</p>;
  if (q.isPending) return <p className="text-sm text-muted">Loading deliveries…</p>;
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <h2 className="font-display text-xl font-semibold">{internal ? "Films" : "Your films"}</h2>
      <p className="mt-1 text-sm text-muted">
        {internal ? "Open a film to review its delivery details." : "Open a film to see what is ready and what happens next."}
      </p>
      <div className="mt-5 divide-y divide-line rounded-xl border border-line">
        {titles.map((t) => (
          <Link
            key={t.id}
            to="/title/$id"
            params={{ id: t.id }}
            className="flex items-center justify-between gap-3 p-4 hover:bg-fg/5"
          >
            <div>
              <p className="text-sm font-semibold">{t.name}</p>
              <p className="text-xs text-muted">
                {t.language}
                {t.year ? ` · ${t.year}` : ""}
              </p>
            </div>
            <span className="rounded-full border border-line px-3 py-1 text-[10px] font-semibold">
              {t.status === "DELIVERED" ? "Delivered" : "Open film"}
            </span>
          </Link>
        ))}
      </div>
      {!titles.length ? <p className="mt-5 text-sm text-muted">No films yet.</p> : null}
    </section>
  );
}

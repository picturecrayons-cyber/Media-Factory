import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { decideBridgeOwnerSubmission, listBridgeAdminOwnerSubmissionQueue, listOwnerSubmissionPackageHistory } from "@/lib/bridge/owner-submission-intake";

export function SuperAdminOwnerSubmissionQueue() {
  const queueQ = useQuery({
    queryKey: ["bridge-admin-owner-submission-queue"],
    queryFn: () => listBridgeAdminOwnerSubmissionQueue(),
    retry: false,
  });
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyTitle, setBusyTitle] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [expandedTitle, setExpandedTitle] = useState<string | null>(null);
  const historyQ = useQuery({
    queryKey: ["bridge-owner-submission-package-history", expandedTitle],
    queryFn: () => listOwnerSubmissionPackageHistory({ data: { titleId: expandedTitle! } }),
    enabled: Boolean(expandedTitle),
    retry: false,
  });

  async function decide(titleId: string, decision: "ACCEPT" | "REQUEST_CORRECTIONS") {
    const reason = reasons[titleId]?.trim() ?? "";
    if (decision === "REQUEST_CORRECTIONS" && !reason) {
      setMessage("Enter a correction reason before requesting changes.");
      return;
    }
    setBusyTitle(titleId);
    setMessage(null);
    try {
      await decideBridgeOwnerSubmission({
        data: {
          titleId,
          decision,
          ...(decision === "REQUEST_CORRECTIONS" ? { reason } : {}),
        },
      });
      await queueQ.refetch();
      setReasons((current) => ({ ...current, [titleId]: "" }));
      setMessage(decision === "ACCEPT"
        ? "Intake accepted. QC, Rights, Legal, Licensing and publication remain separate approvals."
        : "Corrections requested. The owner can update and resubmit the package.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The submission decision could not be saved.");
    } finally {
      setBusyTitle(null);
    }
  }

  if (queueQ.isPending) return <p className="text-sm text-muted">Loading owner submissions…</p>;
  if (queueQ.isError) return (
    <section role="alert" className="rounded-2xl border border-line bg-surface p-5">
      <h2 className="font-display text-2xl font-semibold">New Submissions</h2>
      <p className="mt-2 text-sm text-muted">The Super Admin submission queue is unavailable. Verify the configured database target and access before retrying.</p>
      <button type="button" onClick={() => void queueQ.refetch()} className="mt-3 text-sm font-semibold text-accent underline">Retry</button>
    </section>
  );

  const submissions = queueQ.data?.submissions ?? [];
  return (
    <section aria-labelledby="owner-submissions-title" className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Super Admin · Private queue</p>
        <h2 id="owner-submissions-title" className="mt-1 font-display text-3xl font-semibold">New Submissions</h2>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          Review Finished Film intake packages submitted by verified Creator accounts and active Studio organizations.
          Accepting intake is not QC approval, rights or legal clearance, a licence, Buyer Network listing or Loop publication.
        </p>
      </div>
      {message ? <p role="status" className="rounded-xl border border-line p-3 text-sm">{message}</p> : null}
      {submissions.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line p-8 text-sm text-muted">There are no pending owner submissions.</p>
      ) : (
        <div className="space-y-3">
          {submissions.map((item) => (
            <article key={item.title_id} className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{item.title_name}</h3>
                  <p className="mt-1 text-xs text-muted">
                    {item.owner_organization_name || item.owner_display_name || item.owner_email || "Verified title owner"}
                    {item.owner_organization_name ? " · Studio" : " · Creator"}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Title status: {item.title_status} · Intake: {item.submission_status}
                  </p>
                  {item.submitted_at ? <p className="mt-1 text-xs text-muted">Submitted: {new Date(item.submitted_at).toLocaleString()}</p> : null}
                </div>
                <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">Pending review</span>
              </div>
              <label className="mt-4 block text-sm font-medium">
                Correction reason (required only when requesting changes)
                <textarea
                  value={reasons[item.title_id] ?? ""}
                  onChange={(event) => setReasons((current) => ({ ...current, [item.title_id]: event.target.value }))}
                  maxLength={2000}
                  rows={2}
                  className="mt-2 w-full rounded-xl border border-line-strong bg-elevated px-3 py-2 text-sm"
                  placeholder="Describe the missing or incorrect intake evidence"
                />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyTitle !== null}
                  onClick={() => void decide(item.title_id, "ACCEPT")}
                  className="rounded-full border border-line-strong px-4 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {busyTitle === item.title_id ? "Saving…" : "Accept intake"}
                </button>
                <button
                  type="button"
                  disabled={busyTitle !== null || !(reasons[item.title_id] ?? "").trim()}
                  onClick={() => void decide(item.title_id, "REQUEST_CORRECTIONS")}
                  className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  Request corrections
                </button>
              </div>
              <div className="mt-3 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setExpandedTitle((current) => current === item.title_id ? null : item.title_id)}
                  className="text-sm font-semibold text-accent underline"
                >
                  {expandedTitle === item.title_id ? "Hide immutable package history" : "View immutable package history"}
                </button>
                {expandedTitle === item.title_id ? (
                  <div className="mt-3 space-y-3">
                    {historyQ.isPending ? <p className="text-xs text-muted">Loading package snapshots…</p> : null}
                    {historyQ.isError ? <p role="alert" className="text-xs text-red-600">{historyQ.error.message}</p> : null}
                    {(historyQ.data?.packages ?? []).map((pkg) => (
                      <div key={pkg.id} className="rounded-lg border border-line p-3">
                        <p className="text-xs font-semibold">Package v{pkg.package_version} · {pkg.package_status}</p>
                        <p className="mt-1 text-xs text-muted">Submitted {pkg.submitted_at ? new Date(pkg.submitted_at).toLocaleString() : "—"}</p>
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs font-semibold">Immutable package snapshot</summary>
                          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-elevated p-3 text-[11px]">{JSON.stringify(pkg.package_snapshot, null, 2)}</pre>
                        </details>
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs font-semibold">Audit events</summary>
                          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-elevated p-3 text-[11px]">{JSON.stringify(pkg.events, null, 2)}</pre>
                        </details>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

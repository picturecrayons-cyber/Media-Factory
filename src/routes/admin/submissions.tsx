import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listBridgeOwnerSubmissions } from "@/lib/bridge/user-management";
import { SuperAdminOwnerSubmissionQueue } from "@/components/bridge/super-admin-owner-submission-queue";
import { OwnershipLegalReviewQueue } from "@/components/bridge/creator-ownership-legal-submission";

export const Route = createFileRoute("/admin/submissions")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: OwnerSubmissions,
});

function OwnerSubmissions() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Owner Submissions"><OwnerSubmissionsBody /></BridgeShell>}
    </RequireBridge>
  );
}

function OwnerSubmissionsBody() {
  const query = useQuery({
    queryKey: ["bridge-super-admin-owner-submissions"],
    queryFn: () => listBridgeOwnerSubmissions({ data: { limit: 100 } }),
    retry: false,
  });
  const submissions = query.data?.submissions ?? [];
  return (
    <div className="space-y-4">
      <SuperAdminOwnerSubmissionQueue />
      <OwnershipLegalReviewQueue canDecide canIntake />
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Immutable owner submission register</h2>
        <p className="mt-1 text-sm text-muted">Read-only register of all submitted package versions. Intake and Legal review decisions are captured above and do not advance QC, rights grants or Loop publication.</p>
        <p className="mt-3 text-sm font-semibold">{query.isPending ? "Loading…" : `${submissions.length} submission packages`}</p>
      </section>
      {query.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Submission inventory unavailable: {query.error.message}</p> : null}
      {!query.isPending && !query.isError && submissions.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No owner submission packages have been submitted to the Testing queue.</p> : null}
      <div className="space-y-3">
        {submissions.map((item) => (
          <article key={item.id} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{item.titleName}</h3>
                <p className="mt-1 text-xs text-muted">{item.ownerName || item.ownerEmail || item.ownerUserId}</p>
                {item.organizationName ? <p className="text-xs text-muted">{item.organizationName}</p> : null}
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs">{item.status.replaceAll("_", " ")}</span>
            </div>
            <div className="mt-3 grid gap-2 border-t border-line pt-3 text-xs text-muted sm:grid-cols-3">
              <p>Package version: <strong className="text-fg">{item.packageVersion}</strong></p>
              <p>Recorded events: <strong className="text-fg">{item.eventCount}</strong></p>
              <p>Latest event: <strong className="text-fg">{item.latestAction || "—"}</strong></p>
            </div>
            <p className="mt-2 break-all font-mono text-[10px] text-muted">Submission {item.id} · Title {item.titleId}</p>
            <p className="mt-1 text-xs text-muted">Updated {new Date(item.updatedAt).toLocaleString()}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

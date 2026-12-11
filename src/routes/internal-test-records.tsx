import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { hasPermission } from "@/lib/bridge/rbac";
import {
  archiveInternalTestRecord,
  listInternalTestRecords,
  restoreInternalTestRecord,
} from "@/lib/bridge/internal-test-records";
import { verifyInternalTestRecordAssets } from "@/lib/bridge/internal-test-asset-verification";

export const Route = createFileRoute("/internal-test-records")({ component: InternalTestRecords });

function InternalTestRecords() {
  return (
    <RequireBridge allow="internal">
      {(actor) => {
        if (!hasPermission(actor, "title.internal_test.manage")) {
          return <BridgeShell actor={actor} title="Internal Test Records"><p role="alert">Access denied. This desk is restricted to authorized administrators.</p></BridgeShell>;
        }
        return <BridgeShell actor={actor} title="Internal Test Records"><RecordsDesk /></BridgeShell>;
      }}
    </RequireBridge>
  );
}

type VerificationResult = {
  runId: string;
  titleId: string;
  titleName: string;
  checkedAt: string;
  results: Array<{
    assetId: string | null;
    status: "Verified" | "Missing" | "Mismatch" | "Unable to Check";
    expectedByteSize: number | null;
    observedByteSize: number | null;
    expectedContentType: string | null;
    observedContentType: string | null;
    detail: string;
  }>;
};

function RecordsDesk() {
  const qc = useQueryClient();
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const recordsQ = useQuery({
    queryKey: ["internal-test-records"],
    queryFn: () => listInternalTestRecords(),
    staleTime: 15_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["internal-test-records"] });
    void qc.invalidateQueries({ queryKey: ["bridge-titles"] });
    void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
  };
  const archiveMut = useMutation({
    mutationFn: ({ titleId, reason }: { titleId: string; reason: string }) =>
      archiveInternalTestRecord({ data: { titleId, reason } }),
    onSuccess: () => { toast.success("Internal test record archived"); setArchiveTarget(null); setReason(""); refresh(); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Archive blocked"),
  });
  const restoreMut = useMutation({
    mutationFn: (titleId: string) => restoreInternalTestRecord({ data: { titleId } }),
    onSuccess: () => { toast.success("Internal test record restored"); refresh(); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Restore failed"),
  });
  const verifyMut = useMutation({
    mutationFn: (titleId: string) => verifyInternalTestRecordAssets({ data: { titleId } }),
    onSuccess: (result) => {
      setVerification(result);
      toast.success("Linked asset verification completed");
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Asset verification blocked"),
  });

  if (recordsQ.isPending) return <p>Loading internal test records…</p>;
  if (recordsQ.isError) return <p role="alert">Internal test records could not be loaded. Refresh to retry.</p>;
  const records = recordsQ.data?.records ?? [];
  const archiveReady = recordsQ.data?.archiveReady === true;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Restricted administrative view</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Internal Test Records</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">Test-labelled titles are isolated from Studio, Creator and normal catalogue listings. Assets and historical records remain attached and unchanged.</p>
        </div>
        <Link to="/internal" className="text-sm font-semibold underline">Back to Operations Desk</Link>
      </div>

      {!archiveReady ? <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">Soft-archive is disabled because this database is missing required dependency tables. Restore remains available for previously archived records. Complete the Testing schema verification before enabling archive.</p> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Summary label="Classified records" value={records.length} />
        <Summary label="Active records" value={records.filter((r) => !r.archivedAt).length} />
        <Summary label="Archived records" value={records.filter((r) => Boolean(r.archivedAt)).length} />
      </div>

      {archiveTarget ? (
        <section className="space-y-3 rounded-xl border border-line bg-surface p-4" aria-label="Confirm soft archive">
          <h3 className="font-semibold">Confirm reversible soft-archive</h3>
          <p className="text-sm text-muted">The server will re-check every known dependency inside a transaction, including assets, rights, legal, QC, payments, deliveries, submissions, production links and Loop references. Any asset, rights, legal, QC, payment, delivery, publication, submission or linked record will block this operation.</p>
          <label className="block text-sm">Reason
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated p-3" placeholder="Explain why this record is safe to archive (minimum 8 characters)." />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={reason.trim().length < 8 || archiveMut.isPending} onClick={() => archiveMut.mutate({ titleId: archiveTarget, reason: reason.trim() })}>{archiveMut.isPending ? "Checking dependencies…" : "Confirm soft-archive"}</Button>
            <Button variant="outline" onClick={() => { setArchiveTarget(null); setReason(""); }}>Cancel</Button>
          </div>
        </section>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[850px] text-left text-sm">
          <thead className="bg-elevated text-xs uppercase tracking-wide text-muted">
            <tr><th className="p-3">Record</th><th className="p-3">Status</th><th className="p-3">Assets</th><th className="p-3">Rights / Legal / QC</th><th className="p-3">Primary linked rows</th><th className="p-3">Action</th></tr>
          </thead>
          <tbody>
            {records.map((record) => {
              const dependencyCount = Object.values(record.dependencies).reduce((sum, count) => sum + count, 0);
              const canArchive = archiveReady && !record.archivedAt && record.status === "DRAFT" && dependencyCount === 0;
              return (
                <tr key={record.id} className="border-t border-line align-top">
                  <td className="p-3"><Link to="/title/$id" params={{ id: record.id }} className="font-semibold underline-offset-2 hover:underline">{record.name}</Link><div className="mt-1 max-w-56 break-all font-mono text-[10px] text-muted">{record.id}</div>{record.archivedAt ? <div className="mt-1 text-xs text-muted">Archived: {new Date(record.archivedAt).toLocaleString()}</div> : null}</td>
                  <td className="p-3">{record.status}</td>
                  <td className="p-3 tabular-nums">{record.assets}</td>
                  <td className="p-3 text-xs">Rights: {record.rightsGrants}<br />Legal: {record.legalCases}<br />QC: {record.qcCases}</td>
                  <td className="p-3"><span className={dependencyCount ? "font-semibold text-amber-600" : "text-emerald-600"}>{dependencyCount} primary rows</span><details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">View checks</summary><div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">{Object.entries(record.dependencies).filter(([, count]) => count > 0).map(([key, count]) => <span key={key}>{key}: {count}</span>)}</div></details></td>
                  <td className="space-y-2 p-3">
                    <Button size="sm" variant="outline" disabled={verifyMut.isPending} onClick={() => verifyMut.mutate(record.id)}>
                      {verifyMut.isPending ? "Checking…" : "Verify linked assets"}
                    </Button>
                    {record.archivedAt ? <Button size="sm" variant="outline" disabled={restoreMut.isPending} onClick={() => restoreMut.mutate(record.id)}>Restore</Button> : <Button size="sm" variant="outline" disabled={!canArchive || archiveMut.isPending} onClick={() => { setArchiveTarget(record.id); setReason(""); }} title={!canArchive ? (!archiveReady ? "Archive is disabled until all dependency tables exist in this environment." : "Archive is blocked until the record is DRAFT and all dependencies are zero.") : "Prepare reversible soft-archive"}>Prepare archive</Button>}
                  </td>
                </tr>
              );
            })}
            {!records.length ? <tr><td colSpan={6} className="p-6 text-center text-muted">No internal test records are classified.</td></tr> : null}
          </tbody>
        </table>
      </div>
      {verification ? (
        <section className="space-y-3 rounded-xl border border-line bg-surface p-4" aria-label="Linked asset verification results">
          <div>
            <h3 className="font-semibold">Asset verification: {verification.titleName}</h3>
            <p className="text-xs text-muted">Checked {new Date(verification.checkedAt).toLocaleString()} · Run {verification.runId}</p>
          </div>
          {verification.results.length === 0 ? <p className="text-sm text-muted">No linked assets were found for this record. No OCI requests were made.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs uppercase text-muted"><tr><th className="p-2">Asset ID</th><th className="p-2">Result</th><th className="p-2">Expected / observed size</th><th className="p-2">Detail</th></tr></thead>
                <tbody>{verification.results.map((item) => (
                  <tr key={item.assetId} className="border-t border-line align-top">
                    <td className="break-all p-2 font-mono text-xs">{item.assetId}</td>
                    <td className="p-2 font-semibold">{item.status}</td>
                    <td className="p-2 tabular-nums">{item.expectedByteSize ?? "—"} / {item.observedByteSize ?? "—"}</td>
                    <td className="p-2 text-xs text-muted">{item.detail}<div className="mt-1">{item.expectedContentType ?? "—"} / {item.observedContentType ?? "—"}</div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
      <p className="text-xs text-muted">The displayed dependency summary is not the complete archive test; the server performs the full dependency scan before allowing an archive. Soft-archive changes only title visibility metadata and records an administrative event. It never deletes assets, grants, legal cases, QC evidence or history. Restore returns the previous title status.</p>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p></div>;
}

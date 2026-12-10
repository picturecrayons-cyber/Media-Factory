import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listTitles } from "@/lib/bridge/titles";
import { createTvodReconciliationSnapshot, listTvodReconciliationSnapshots } from "@/lib/bridge/tvod-reconciliation";
import { TvodSettlementEvidencePanel } from "@/components/bridge/tvod-settlement-evidence-panel";

function dateOnly(date: Date) { return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0"); }

export function TvodReconciliationPanel() {
  const qc = useQueryClient();
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles(), retry: 1 });
  const titles = titlesQ.data?.titles ?? [];
  const [titleId, setTitleId] = useState("");
  const [start, setStart] = useState(() => dateOnly(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [end, setEnd] = useState(() => dateOnly(new Date()));
  const selectedTitleId = titleId || titles[0]?.id || "";
  const snapshotsQ = useQuery({
    queryKey: ["bridge-tvod-snapshots", selectedTitleId],
    queryFn: () => listTvodReconciliationSnapshots({ data: { titleId: selectedTitleId, limit: 5 } }),
    enabled: Boolean(selectedTitleId),
    retry: 1,
  });
  const create = useMutation({
    mutationFn: () => createTvodReconciliationSnapshot({
      data: {
        titleId: selectedTitleId,
        periodStart: new Date(start + "T00:00:00.000Z").toISOString(),
        periodEnd: new Date(new Date(end + "T00:00:00.000Z").getTime() + 24 * 60 * 60 * 1000).toISOString(),
      },
    }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["bridge-tvod-snapshots", selectedTitleId] }); },
  });
  const latest = snapshotsQ.data?.snapshots[0];
  const latestSnapshot = latest ? JSON.parse(latest.snapshot_json) as { source?: { providerEvidenceComplete?: boolean; providerFeeEvidenceComplete?: boolean; verifiedProviderPayments?: number; loopPaymentEvents?: number; providerCheckLimit?: number }; totalsPaise?: Record<string, number>; allocation?: { status: string; reason: string }; settlement?: { status: string; note: string } } : undefined;
  const money = (value?: number) => value == null ? "Not recorded" : "₹" + (value / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });

  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-4">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Finance control</p><h2 className="mt-1 font-display text-xl font-semibold">TVOD reconciliation</h2><p className="mt-1 text-sm text-muted">Builds an immutable snapshot from existing verified payment and financial-ledger evidence. It does not calculate a payout or mark a settlement paid.</p></div>
      {titlesQ.isError ? <p role="alert" className="text-sm text-muted">Title list unavailable; reconciliation cannot proceed.</p> : (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm sm:col-span-1">Title<select className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={selectedTitleId} onChange={(e) => setTitleId(e.target.value)}>{titles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}</select></label>
          <label className="text-sm">Period start<input type="date" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="text-sm">Period end (inclusive)<input type="date" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
      )}
      <button type="button" disabled={!selectedTitleId || !start || !end || end < start || create.isPending} onClick={() => create.mutate()} className="rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg disabled:opacity-50">{create.isPending ? "Creating snapshot…" : "Create reconciliation snapshot"}</button>
      {create.isError ? <p role="alert" className="text-sm text-red-600">{create.error instanceof Error ? create.error.message : "Snapshot creation failed."}</p> : null}
      {snapshotsQ.isPending ? <p className="text-sm text-muted">Loading saved snapshots…</p> : null}
      {snapshotsQ.isError ? <p className="text-sm text-muted">Snapshot history unavailable.</p> : null}
      {latest && latestSnapshot ? (
        <div className="border-t border-line pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Latest snapshot</h3><span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">UNVERIFIED</span></div>
          <p className="text-xs text-muted">Created {new Date(latest.created_at).toLocaleString("en-IN")} · {latest.id}</p>
          {(!latestSnapshot.source?.providerEvidenceComplete || !latestSnapshot.source?.providerFeeEvidenceComplete) ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Provider payment or fee/tax evidence is incomplete. These totals are provisional and must not be used for payout or final settlement.</p> : null}
          <div className="grid gap-2 sm:grid-cols-3">
            {Object.entries(latestSnapshot.totalsPaise ?? {}).map(([key, value]) => <div key={key} className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{key.replaceAll(/([A-Z])/g, " $1")}</p><p className="mt-1 text-sm font-semibold">{money(value)}</p></div>)}
          </div>
          <p className="text-sm">Allocation: <strong>{latestSnapshot.allocation?.status ?? "NOT CALCULATED"}</strong> — {latestSnapshot.allocation?.reason}</p>
          <p className="text-sm">Settlement: <strong>{latestSnapshot.settlement?.status ?? "UNVERIFIED"}</strong> — {latestSnapshot.settlement?.note}</p>
          <TvodSettlementEvidencePanel titleId={selectedTitleId} snapshotId={latest.id} />
          <details><summary className="cursor-pointer text-sm font-semibold">Snapshot evidence</summary><pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-elevated p-3 text-xs whitespace-pre-wrap">{JSON.stringify(latestSnapshot, null, 2)}</pre></details>
        </div>
      ) : null}
    </section>
  );
}

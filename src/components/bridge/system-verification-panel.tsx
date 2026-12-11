import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listSystemVerificationRuns, runManualSystemVerification } from "@/lib/bridge/system-verification";

function fmt(value: string | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Not recorded";
}

export function SystemVerificationPanel() {
  const qc = useQueryClient();
  const manual = useMutation({ mutationFn: () => runManualSystemVerification({ data: {} }), onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["bridge-system-verification"] }); } });
  const query = useQuery({
    queryKey: ["bridge-system-verification"],
    queryFn: () => listSystemVerificationRuns({ data: { limit: 10 } }),
    retry: 1,
    refetchInterval: 60_000,
  });
  if (query.isPending) return <section className="rounded-xl border border-line p-4"><h2 className="font-semibold">System Verification</h2><p className="mt-2 text-sm text-muted">Loading persisted verification history…</p></section>;
  if (query.isError) return <section className="rounded-xl border border-line p-4"><h2 className="font-semibold">System Verification</h2><p role="alert" className="mt-2 text-sm text-muted">Verification history unavailable. No PASS state is assumed.</p></section>;
  const latest = query.data.runs[0];
  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Founder Centre</p><h2 className="mt-1 font-display text-xl font-semibold">System Verification</h2></div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{latest?.stale ? "STALE · NOT VERIFIED" : latest?.status ?? "NOT VERIFIED"}</span>
      </div>
      {!latest ? <p className="text-sm text-muted">No verification run has been recorded. The first scheduled run requires CRON_SECRET to be configured in Vercel.</p> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><p className="text-xs text-muted">Last checked</p><p className="mt-1 text-sm font-medium">{fmt(latest.checkedAt)}</p></div>
            <div><p className="text-xs text-muted">Next check</p><p className="mt-1 text-sm font-medium">{fmt(latest.nextCheckAt)}</p></div>
          </div>
          {latest.errorSummary ? <p className="rounded-lg border border-line p-3 text-sm">Error details: {latest.errorSummary}</p> : null}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Evidence</h3>
            {latest.checks.map((check) => (
              <div key={check.key} className="flex flex-wrap items-start justify-between gap-2 border-t border-line pt-2">
                <div className="min-w-0"><p className="text-sm font-medium">{check.key.replaceAll("_", " ")}</p><p className="text-xs text-muted">{check.summary}</p></div>
                <span className="text-xs font-semibold">{check.status}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={manual.isPending} onClick={() => manual.mutate()} className="rounded-full border border-line px-4 py-2 text-xs font-semibold disabled:opacity-50">{manual.isPending ? "Checking…" : "Run verification now"}</button>{manual.isError ? <span role="alert" className="text-xs text-red-600">{manual.error instanceof Error ? manual.error.message : "Manual verification failed."}</span> : null}</div>
      <p className="text-xs text-muted">A configuration flag is not a functional integration test. External services remain NOT VERIFIED until independently tested. PASS records older than 60 minutes are downgraded.</p>
      {query.data.runs.length > 1 ? <details className="border-t border-line pt-3"><summary className="cursor-pointer text-sm font-semibold">Previous runs ({query.data.runs.length - 1})</summary><div className="mt-2 space-y-2">{query.data.runs.slice(1).map((run) => <p key={run.id} className="text-xs text-muted">{fmt(run.checkedAt)} · {run.source} · {run.stale ? "NOT VERIFIED (stale)" : run.status}</p>)}</div></details> : null}
    </section>
  );
}

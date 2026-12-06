import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listAuditLogs } from "@/lib/bridge/titles";

export const Route = createFileRoute("/admin/audit")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: AuditLog,
});

function AuditLog() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Audit Log"><AuditLogBody /></BridgeShell>}
    </RequireBridge>
  );
}

function AuditLogBody() {
  const logsQ = useQuery({
    queryKey: ["bridge-audit-log-control-centre"],
    queryFn: () => listAuditLogs(),
    retry: false,
  });
  const logs = logsQ.data?.logs ?? [];
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Append-only operational history</h2>
        <p className="mt-1 text-sm text-muted">Identity, role, membership and workflow events are read from the existing Bridge audit ledger. This page is read-only.</p>
        <p className="mt-3 text-sm font-semibold">{logsQ.isPending ? "Loading…" : `${logs.length} recent events`}</p>
      </section>
      {logsQ.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Audit ledger unavailable: {logsQ.error.message}</p> : null}
      {!logsQ.isPending && !logsQ.isError && logs.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No audit events are available.</p> : null}
      <div className="space-y-2">
        {logs.map((log) => (
          <article key={log.id} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{log.action}</p>
              <time className="text-xs text-muted">{new Date(log.createdAt).toLocaleString()}</time>
            </div>
            <p className="mt-1 break-all font-mono text-xs text-muted">{log.entityType}:{log.entityId || "—"}</p>
            <p className="mt-1 break-all text-xs text-muted">Actor: {log.actorUserId}</p>
            {log.metadata ? <details className="mt-3 text-xs"><summary className="cursor-pointer text-muted">Event metadata</summary><pre className="mt-2 overflow-x-auto rounded-lg bg-elevated p-3 whitespace-pre-wrap">{log.metadata}</pre></details> : null}
          </article>
        ))}
      </div>
    </div>
  );
}

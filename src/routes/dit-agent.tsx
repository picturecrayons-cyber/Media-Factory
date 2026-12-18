import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/dit-agent")({ component: DitAgentWorkspace });

function DitAgentWorkspace() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="DIT Agent workspace">
          <div className="mx-auto max-w-6xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm text-muted">Dedicated Studio workspace</p>
                <h2 className="font-display text-xl font-semibold">Camera ingest and verification</h2>
              </div>
              <Link to="/studio" className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Back to Dashboard</Link>
            </div>
            <nav aria-label="DIT workspace sections" className="flex flex-wrap gap-2">
              {["Ingest", "Camera-card manifests", "Primary Vault", "Recovery Vault", "Copy verification", "DIT sign-off", "Ingest history"].map((label) => (
                <span key={label} className="rounded-full border border-line px-3 py-1.5 text-xs text-muted">{label}</span>
              ))}
            </nav>
            <DitAgentDesk actor={actor} />
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

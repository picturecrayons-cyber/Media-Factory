import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio/dit")({ component: StudioDit });

function StudioDit() {
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="DIT & Storage">
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-display text-xl font-semibold">Camera-card ingest</h2><p className="mt-1 text-sm text-muted">Register source manifests, upload original camera files to OCI Primary, verify the independent Recovery copy and record operator sign-off. Ingest remains subject to the server-side Studio DIT role and title-scope checks.</p></section>
      <DitAgentDesk actor={actor} />
    </div>
  </BridgeShell>}</RequireBridge>;
}

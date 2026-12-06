import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { getBridgeIntegrationStatus } from "@/lib/bridge/user-management";

export const Route = createFileRoute("/admin/integrations")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Integrations,
});

const LABELS: Record<string, string> = {
  postgres: "PostgreSQL",
  supabase: "Supabase Auth / API",
  razorpay: "Razorpay",
  razorpayWebhook: "Razorpay Webhook",
  oci: "Oracle OCI Primary Storage",
  ociRecovery: "Oracle OCI Recovery Vault",
  mail: "SMTP Email",
  hostingerIncomingWebhook: "Hostinger Incoming Webhook",
};

function Integrations() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Integrations"><IntegrationsBody /></BridgeShell>}
    </RequireBridge>
  );
}

function IntegrationsBody() {
  const query = useQuery({
    queryKey: ["bridge-super-admin-integrations"],
    queryFn: () => getBridgeIntegrationStatus(),
    retry: false,
  });
  const entries = Object.entries(query.data?.integrations ?? {});
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Server configuration inventory</h2>
        <p className="mt-1 text-sm text-muted">This is a safe configuration-presence check. It does not expose secrets and does not claim that a provider connection or transaction has been tested.</p>
        {query.data?.checkedAt ? <p className="mt-2 text-xs text-muted">Checked {new Date(query.data.checkedAt).toLocaleString()}</p> : null}
      </section>
      {query.isPending ? <p className="text-sm text-muted">Checking configured integrations…</p> : null}
      {query.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Integration configuration unavailable: {query.error.message}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {entries.map(([key, configured]) => (
          <article key={key} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
            <div>
              <h3 className="font-semibold">{LABELS[key] || key}</h3>
              <p className="mt-1 text-xs text-muted">Configuration presence only</p>
            </div>
            <span className={configured ? "rounded-full border border-emerald-600/40 px-3 py-1 text-xs text-emerald-700" : "rounded-full border border-amber-600/40 px-3 py-1 text-xs text-amber-700"}>
              {configured ? "Configured" : "Missing"}
            </span>
          </article>
        ))}
      </div>
    </div>
  );
}

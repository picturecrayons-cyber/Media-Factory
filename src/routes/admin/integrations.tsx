import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { checkBridgeIntegrationHealth } from "@/lib/bridge/integration-health";
import { getBridgeIntegrationStatus } from "@/lib/bridge/user-management";

export const Route = createFileRoute("/admin/integrations")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Integrations,
});

const LABELS: Record<string, string> = {
  postgres: "PostgreSQL",
  supabase: "Supabase Auth / API",
  razorpay: "Razorpay API",
  razorpayWebhook: "Razorpay Webhook",
  oci: "Oracle OCI Primary Storage",
  ociRecovery: "Oracle OCI Recovery Vault",
  mail: "SMTP Email",
  hostingerIncomingWebhook: "Hostinger Incoming Webhook",
  founderSuperAdminIdentity: "Founder Super Admin identity binding",
  existingSuperAdminIdentity: "Existing Super Admin identity binding",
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
  const health = useMutation({ mutationFn: () => checkBridgeIntegrationHealth() });
  const entries = Object.entries(query.data?.integrations ?? {});
  const healthByKey = new Map((health.data?.checks ?? []).map((item) => [item.key, item]));

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Integration configuration & connection checks</h2>
        <p className="mt-1 text-sm text-muted">Configuration presence is shown separately from read-only connectivity checks. Checks never send email, create payments, write storage objects or change publication state.</p>
        {query.data?.checkedAt ? <p className="mt-2 text-xs text-muted">Configuration checked {new Date(query.data.checkedAt).toLocaleString()}</p> : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="button" disabled={health.isPending || query.isPending || query.isError} onClick={() => health.mutate()}>
            {health.isPending ? "Checking providers…" : "Run read-only connection checks"}
          </Button>
          {health.data?.checkedAt ? <span className="text-xs text-muted">Last tested {new Date(health.data.checkedAt).toLocaleString()}</span> : null}
        </div>
        {health.isError ? <p role="alert" className="mt-3 text-sm text-accent">Connection checks unavailable: {health.error.message}</p> : null}
      </section>
      {query.data?.identityBinding ? (
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="font-display text-lg font-semibold">Current Super Admin identity binding</h2>
          <p className="mt-1 text-xs text-muted">Read-only session identity summary. User IDs and email addresses are never displayed here.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <IdentityItem label="Internal role" value={query.data.identityBinding.internalRole || "Not assigned"} />
            <IdentityItem label="Account type" value={query.data.identityBinding.accountType} />
            <IdentityItem label="Email verification" value={query.data.identityBinding.emailVerified ? "Verified" : "Not verified"} />
            <IdentityItem label="Founder identity binding" value={query.data.identityBinding.founderIdentityBound ? "Bound" : "Not bound"} />
            <IdentityItem label="Existing Super Admin binding" value={query.data.identityBinding.existingSuperAdminIdentityBound ? "Bound" : "Not bound"} />
            <IdentityItem label="Organisation association" value={query.data.identityBinding.organizationLinked ? "Linked" : "Missing"} />
          </div>
        </section>
      ) : null}
      {query.isPending ? <p className="text-sm text-muted">Checking configured integrations…</p> : null}
      {query.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Integration configuration unavailable: {query.error.message}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {entries.map(([key, configured]) => {
          const result = healthByKey.get(key);
          const state = result?.status ?? (configured ? "CONFIGURED" : "MISSING");
          return (
            <article key={key} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
              <div className="min-w-0">
                <h3 className="font-semibold">{LABELS[key] || key}</h3>
                <p className="mt-1 text-xs text-muted">{result?.detail ?? "Configuration presence only"}</p>
                {result?.durationMs != null ? <p className="mt-1 text-[11px] text-muted tabular-nums">{result.durationMs} ms</p> : null}
              </div>
              <span className={
                state === "HEALTHY" || state === "CONFIGURED_ONLY" ? "shrink-0 rounded-full border border-emerald-600/40 px-3 py-1 text-xs text-emerald-700" :
                state === "MISSING" ? "shrink-0 rounded-full border border-line px-3 py-1 text-xs text-muted" :
                state === "CONFIGURED" ? "shrink-0 rounded-full border border-line px-3 py-1 text-xs text-muted" :
                "shrink-0 rounded-full border border-amber-600/40 px-3 py-1 text-xs text-amber-700"
              }>{state.replaceAll("_", " ")}</span>
            </article>
          );
        })}
      </div>
      {health.data?.checks.some((item) => item.status === "FAILED") ? <p className="rounded-xl border border-line p-3 text-xs text-muted">A failed check reports connectivity or authorization only. No secret values or provider response bodies are shown.</p> : null}
    </div>
  );
}

function IdentityItem({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-line bg-elevated p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-sm font-semibold">{value}</p></div>;
}

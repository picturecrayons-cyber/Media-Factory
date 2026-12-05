import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import type { BridgeActor } from "@/lib/bridge/session";
import { getAdminStorageOverview } from "@/lib/bridge/admin-storage";

export const Route = createFileRoute("/admin/storage")({ component: AdminStorageControlCenter });

function AdminStorageControlCenter() {
  return <RequireBridge allow="super_admin">{(actor) => <BridgeShell actor={actor} title="OCI Storage Control"><StorageBody /></BridgeShell>}</RequireBridge>;
}

function StorageBody() {
  const query = useQuery({ queryKey: ["admin-oci-storage-overview"], queryFn: () => getAdminStorageOverview(), retry: 1, refetchInterval: 60_000 });
  const data = query.data;
  if (query.isPending) return <p className="p-6 text-sm text-muted">Loading Bridge OCI inventory…</p>;
  if (query.isError || !data) return <p role="alert" className="rounded-xl border border-line p-5 text-sm">Storage inventory unavailable. No storage or publication state is assumed.</p>;

  const configured = data.storage.credentialsConfigured && data.storage.primaryConfigured && data.storage.recoveryConfigured && data.storage.separateBuckets;
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link to="/admin" className="text-sm text-accent hover:underline">← Super Admin</Link>
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Bridge Production Control Plane</p>
        <h2 className="font-display text-2xl font-semibold">OCI Storage & Loop Publishing</h2>
        <p className="max-w-3xl text-sm text-muted">Uses the existing Bridge OCI account and the existing DIT, asset, publication and audit records. Storage credentials and object paths remain server-only.</p>
      </header>

      <section className="rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h3 className="font-semibold">Oracle Cloud Infrastructure</h3><p className="text-xs text-muted">{data.storage.region ?? "Region not configured"} · Existing Bridge storage</p></div>
          <Status ok={configured} label={configured ? "Configuration present" : "Configuration incomplete"} />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Server credentials" value={data.storage.credentialsConfigured ? "Present" : "Missing"} />
          <Metric label="Primary bucket" value={data.storage.primaryConfigured ? "Configured" : "Missing"} />
          <Metric label="Recovery bucket" value={data.storage.recoveryConfigured ? "Configured" : "Missing"} />
          <Metric label="Separate buckets" value={data.storage.separateBuckets ? "Verified" : "Not verified"} />
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="DIT ingest sessions" value={data.sessions.total} detail={`${data.sessions.signed_off} signed off · ${data.sessions.ready_for_signoff} awaiting sign-off`} />
        <Metric label="Verified storage objects" value={data.objects.verified} detail={`${data.objects.pending} pending · ${data.objects.failed} failed`} />
        <Metric label="Primary / Recovery copies" value={`${data.objects.primary_count} / ${data.objects.recovery_count}`} detail={`${data.copies.primary_verified} / ${data.copies.recovery_verified} copy verifications`} />
        <Metric label="Registered assets" value={data.assets.total} detail={`${data.assets.masters} masters · ${data.assets.artwork} artwork · ${data.assets.trailers} trailers`} />
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Loop publication authority</h3><Status ok={false} label="Production release HOLD" /></div>
        <p className="text-sm text-muted">Bridge remains the only publication authority. These records are status indicators, not a bypass around QC, Legal, rights, title certification, payment or entitlement checks.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Metric label="Publication records" value={data.publications.total} />
          <Metric label="Authorized records" value={data.publications.authorized} />
          <Metric label="Pending / revoked" value={`${data.publications.pending} / ${data.publications.revoked}`} />
        </div>
        <p className="text-xs text-muted">Publishing actions remain disabled in this initial control-center release until the Bridge HMAC media proxy and the complete end-to-end release checks are verified.</p>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4 space-y-3">
        <h3 className="font-semibold">Recent storage and publication audit</h3>
        {data.audit.length ? <div className="divide-y divide-line">{data.audit.map((item, index) => <div key={item.action + item.createdAt + index} className="py-3 text-sm"><p className="font-medium">{item.action}</p><p className="text-xs text-muted">{item.entityType} · {item.entityId ?? "—"} · {new Date(item.createdAt).toLocaleString()}</p></div>)}</div> : <p className="text-sm text-muted">No matching audit events recorded.</p>}
      </section>
      <p className="text-xs text-muted">Read-only control center · No OCI transfer, database mutation, film approval or publication is triggered by this page.</p>
    </div>
  );
}

function Metric({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return <div className="rounded-xl border border-line p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>{detail ? <p className="mt-1 text-xs text-muted">{detail}</p> : null}</div>;
}
function Status({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${ok ? "border-emerald-500/40 text-emerald-600" : "border-amber-500/40 text-amber-600"}`}>{label}</span>;
}

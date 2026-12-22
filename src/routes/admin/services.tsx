import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SaveEditActions } from "@/components/bridge/save-edit-actions";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listServiceReadiness, updateServiceAvailability } from "@/lib/bridge/business-enquiries";

export const Route = createFileRoute("/admin/services")({ component: ServiceReadinessDesk });

function ServiceReadinessDesk() {
  return <RequireBridge allow="internal">{(actor) => <BridgeShell actor={actor} title="Commercial Pricing & Service Readiness"><ServiceBody actor={actor} /></BridgeShell>}</RequireBridge>;
}

function ServiceBody({ actor }: { actor: { internalRole: string | null } }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["bridge-service-readiness"], queryFn: () => listServiceReadiness(), retry: 1 });
  const update = useMutation({ mutationFn: updateServiceAvailability, onSuccess: () => qc.invalidateQueries({queryKey:["bridge-service-readiness"]}) });
  if (query.isPending) return <p className="text-sm text-muted">Loading service catalogue and rates…</p>;
  if (query.isError || !query.data) return <p role="alert" className="rounded-xl border border-line p-5 text-sm">Service readiness data is unavailable. Confirm the Testing DB migration and Preview database binding.</p>;

  const services = (query.data as any).services as any[];
  const taxRates = (query.data as any).taxRates as any[];
  const canEditAvailability = actor.internalRole === "admin" || actor.internalRole === "super_admin";
  const priced = services.filter((s) => s.base_price_paise !== null && s.base_price_paise !== undefined).length;
  const verified = services.filter((s) => s.fulfillment_status !== "UNVERIFIED").length;
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Commercial readiness</p>
        <h2 className="mt-2 font-display text-2xl font-semibold">Service rates & fulfilment status</h2>
        <p className="mt-2 text-xs text-muted">Finance can view configured customer rates. Only Admin / Super Admin can update operational availability. No Legal or QC decision is purchasable.</p>
        <p className="mt-2 text-sm leading-7 text-muted">Prices below come from the active service-rate records. Operational availability is a separate Admin verification and remains unverified until a staff member records a decision and note.</p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Metric label="Customer-visible services" value={services.length} />
          <Metric label="With active rate" value={priced} />
          <Metric label="Availability verified" value={verified} />
          <Metric label="Active tax rates" value={taxRates.length} />
        </div>
      </section>
      <div className="space-y-3">
        {services.map((service) => <ServiceCard key={service.code} service={service} saving={update.isPending} editable={canEditAvailability} onSave={async (data) => { await update.mutateAsync({data}); }} />)}
      </div>
      <section className="rounded-xl border border-line bg-surface p-4"><h3 className="font-semibold">Tax configuration</h3>{taxRates.length ? taxRates.map((rate:any) => <p key={rate.id} className="mt-2 text-sm">{rate.currency} · {rate.rate_percent}% · effective {new Date(rate.effective_from).toLocaleDateString("en-IN")}</p>) : <p className="mt-2 text-sm text-muted">NOT CONFIGURED — no tax rate is active. Checkout remains blocked until Finance confirms service-specific tax treatment.</p>}<p className="mt-2 text-xs text-muted">Profitability certification: NOT VERIFIED. Ledger reconciliation and collected/settled payment evidence are still required.</p></section>
      {update.isError ? <p role="alert" className="text-sm text-accent">Update failed: {update.error instanceof Error ? update.error.message : "Unknown error"}</p> : null}
    </div>
  );
}

function Metric({label,value}:{label:string;value:number}) {
  return <div className="rounded-xl bg-white p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>;
}

function ServiceCard({service,saving,editable,onSave}:{service:any;saving:boolean;editable:boolean;onSave:(data:{serviceCode:string;status:"UNVERIFIED"|"AVAILABLE"|"LIMITED"|"PAUSED";note:string})=>Promise<void>}) {
  const [status,setStatus] = useState(service.fulfillment_status as "UNVERIFIED"|"AVAILABLE"|"LIMITED"|"PAUSED");
  const [note,setNote] = useState(service.fulfillment_note ?? "");
  const [editing,setEditing] = useState(false);
  const hasRate = service.base_price_paise !== null && service.base_price_paise !== undefined;
  const price = hasRate ? new Intl.NumberFormat("en-IN",{style:"currency",currency:service.currency || "INR",maximumFractionDigits:2}).format(Number(service.base_price_paise)/100) : null;
  return (
    <article className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0"><h3 className="font-semibold">{service.name}</h3><p className="mt-1 text-xs text-muted">{service.code} · {service.category} · {service.pricing_method} / {service.unit_label}</p></div>
        <span className="rounded-full border border-line px-3 py-1 text-xs">{status.replaceAll("_"," ")}</span>
      </div>
      <div className="mt-3 rounded-xl bg-white p-3">
        <p className="text-xs text-muted">Active configured rate</p>
        {hasRate ? <p className="mt-1 text-lg font-semibold">{price}{service.minimum_price_paise && Number(service.minimum_price_paise) !== Number(service.base_price_paise) ? <span className="text-sm font-normal text-muted"> · minimum {new Intl.NumberFormat("en-IN",{style:"currency",currency:service.currency || "INR"}).format(Number(service.minimum_price_paise)/100)}</span> : null}</p> : <p className="mt-1 text-sm font-semibold">No active rate configured</p>}
        {service.cost_basis_paise !== null && service.cost_basis_paise !== undefined ? <p className="mt-1 text-xs text-muted">Recorded cost basis: {new Intl.NumberFormat("en-IN",{style:"currency",currency:service.currency || "INR"}).format(Number(service.cost_basis_paise)/100)}</p> : <p className="mt-1 text-xs text-muted">Cost basis: NOT CONFIGURED</p>}
        {service.target_margin_percent !== null && service.target_margin_percent !== undefined ? <p className="mt-1 text-xs text-muted">Target gross margin: {Number(service.target_margin_percent)}%</p> : <p className="mt-1 text-xs text-muted">Target gross margin: NOT CONFIGURED</p>}
        {service.source_note ? <p className="mt-1 text-xs text-muted">{service.source_note}</p> : null}
        {service.effective_from ? <p className="mt-1 text-[11px] text-muted">Effective from {new Date(service.effective_from).toLocaleDateString("en-IN")}</p> : null}
      </div>
      {editable ? <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
        <label className="text-xs font-semibold text-muted">Fulfilment status
          <select disabled={!editing} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="UNVERIFIED">Not verified</option><option value="AVAILABLE">Available</option><option value="LIMITED">Limited</option><option value="PAUSED">Paused</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Verification note
          <input disabled={!editing} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Capacity, provider, scope or reason" />
        </label>
        <SaveEditActions size="sm" editing={editing} saving={saving} saveLabel="Save status" disabled={status !== "UNVERIFIED" && note.trim().length < 10} onEdit={() => setEditing(true)} onSave={() => void onSave({serviceCode:service.code,status,note}).then(() => setEditing(false)).catch(() => {})} />
      </div> : <p className="mt-3 text-xs text-muted">Operational availability changes are restricted to Admin / Super Admin.</p>}
      {service.availability_verified_at ? <p className="mt-2 text-[11px] text-muted">Last verified {new Date(service.availability_verified_at).toLocaleString("en-IN")}</p> : null}
    </article>
  );
}

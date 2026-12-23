import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listServiceReadiness, updateServiceAvailability } from "@/lib/bridge/business-enquiries";
import { configureServiceRate, configureTaxRate } from "@/lib/bridge/commercial-admin";

export const Route = createFileRoute("/admin/services")({ component: ServiceReadinessDesk });

type RatePayload = {
  serviceCode: string;
  basePricePaise: number;
  minimumPricePaise: number;
  costBasisPaise: number;
  targetMarginPercent: number;
  pricingConfig: Record<string, unknown>;
  sourceNote: string;
  activate: boolean;
};

function ServiceReadinessDesk() {
  return <RequireBridge allow="internal">{(actor) => <BridgeShell actor={actor} title="Commercial Pricing & Service Readiness"><ServiceBody actor={actor} /></BridgeShell>}</RequireBridge>;
}

function ServiceBody({ actor }: { actor: { internalRole: string | null } }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["bridge-service-readiness"], queryFn: () => listServiceReadiness(), retry: 1 });
  const update = useMutation({ mutationFn: updateServiceAvailability, onSuccess: () => qc.invalidateQueries({ queryKey: ["bridge-service-readiness"] }) });
  const rateUpdate = useMutation({ mutationFn: configureServiceRate, onSuccess: () => qc.invalidateQueries({ queryKey: ["bridge-service-readiness"] }) });
  const taxUpdate = useMutation({ mutationFn: configureTaxRate, onSuccess: () => qc.invalidateQueries({ queryKey: ["bridge-service-readiness"] }) });
  if (query.isPending) return <p className="text-sm text-muted">Loading service catalogue and rates…</p>;
  if (query.isError || !query.data) return <p role="alert" className="rounded-xl border border-line p-5 text-sm">Service readiness data is unavailable. Confirm the Testing DB migration and Preview database binding.</p>;

  const services = (query.data as any).services as any[];
  const taxRates = (query.data as any).taxRates as any[];
  const taxEvidenceSchemaReady = Boolean((query.data as any).taxEvidenceSchemaReady);
  const canConfigure = actor.internalRole === "finance" || actor.internalRole === "super_admin";
  const canEditAvailability = actor.internalRole === "admin" || actor.internalRole === "super_admin";
  const priced = services.filter((s) => s.base_price_paise !== null && s.base_price_paise !== undefined).length;
  const verified = services.filter((s) => s.fulfillment_status !== "UNVERIFIED").length;
  const activeTax = taxRates.filter((rate: any) => Boolean(rate.service_code)).length;
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Commercial readiness</p>
        <h2 className="mt-2 font-display text-2xl font-semibold">Service rates & fulfilment status</h2>
        <p className="mt-2 text-xs text-muted">Finance and Super Admin can configure versioned rates and tax evidence. Only Admin / Super Admin can verify operational availability. Legal and QC decisions are never purchasable.</p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Customer-visible services" value={services.length} />
          <Metric label="With active rate" value={priced} />
          <Metric label="Availability verified" value={verified} />
          <Metric label="Active service tax rates" value={activeTax} />
        </div>
      </section>

      {canConfigure ? (
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h3 className="font-semibold">Finance configuration access</h3>
          <p className="mt-1 text-sm text-muted">Save a draft rate now; activate only after source-backed vendor/labour/storage/transfer costs and Finance-approved minimum price are recorded. The minimum selling price must cover cost at the target gross margin.</p>
          <p className="mt-2 text-xs text-muted">Formula: minimum selling price = total delivery cost ÷ (1 − target gross margin).</p>
          <p className="mt-2 text-xs text-muted">No tax rate is assumed. A tax rate can be activated only with a Finance/CA treatment reference.</p>
        </section>
      ) : (
        <section className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">Read-only commercial view</h3>
          <p className="mt-1 text-sm text-muted">Finance and Super Admin configuration controls are restricted to those verified internal roles.</p>
        </section>
      )}

      <div className="space-y-3">
        {services.map((service) => (
          <ServiceCard
            key={service.code}
            service={service}
            saving={update.isPending || rateUpdate.isPending}
            editable={canEditAvailability}
            canConfigure={canConfigure}
            onSaveAvailability={async (data) => { await update.mutateAsync({ data }); }}
            onSaveRate={async (data) => { await rateUpdate.mutateAsync({ data }); }}
          />
        ))}
      </div>

      <section className="rounded-xl border border-line bg-surface p-4">
        <h3 className="font-semibold">Tax configuration</h3>
        {taxRates.length ? taxRates.map((rate: any) => (
          <div key={rate.id} className="mt-2 rounded-lg bg-white p-3 text-sm">
            <p className="font-semibold">{rate.service_code || "UNMAPPED LEGACY RATE"} · v{rate.version || "legacy"} · {rate.currency} · {rate.rate_percent}% · {new Date(rate.effective_from).toLocaleDateString("en-IN")}</p>
            <p className="mt-1 text-xs text-muted">Evidence: {rate.tax_treatment_reference || "NOT RECORDED"}</p>
          </div>
        )) : <p className="mt-2 text-sm text-muted">NOT CONFIGURED — no tax rate is active. Checkout remains blocked until Finance confirms service-specific tax treatment.</p>}
        {canConfigure && !taxEvidenceSchemaReady ? <p className="mt-3 rounded-lg border border-line p-3 text-xs text-muted">Tax configuration is temporarily disabled: the tax-evidence migration is not yet applied to this database. Apply it only through the approved migration process.</p> : null}
        {canConfigure && taxEvidenceSchemaReady ? <TaxConfigForm services={services.filter((s) => ["BILLABLE", "PASS_THROUGH"].includes(s.classification))} saving={taxUpdate.isPending} onSave={async (data) => { await taxUpdate.mutateAsync({ data }); }} /> : null}
        {taxUpdate.isError ? <p role="alert" className="mt-2 text-sm text-accent">Tax update failed: {taxUpdate.error instanceof Error ? taxUpdate.error.message : "Unknown error"}</p> : null}
        <p className="mt-2 text-xs text-muted">Profitability certification: NOT VERIFIED. Reconcile collected/settled revenue, refunds, gateway fees, vendor costs and settlements before reporting profit.</p>
      </section>
      {update.isError ? <p role="alert" className="text-sm text-accent">Availability update failed: {update.error instanceof Error ? update.error.message : "Unknown error"}</p> : null}
      {rateUpdate.isError ? <p role="alert" className="text-sm text-accent">Rate update failed: {rateUpdate.error instanceof Error ? rateUpdate.error.message : "Unknown error"}</p> : null}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl bg-white p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>;
}

function TaxConfigForm({ services, saving, onSave }: { services: Array<{ code: string; name: string; unit_label: string }>; saving: boolean; onSave: (data: { serviceCode: string; ratePercent: number; taxTreatmentReference: string; activate: boolean }) => Promise<void> }) {
  const [serviceCode, setServiceCode] = useState(services[0]?.code ?? "");
  const [rate, setRate] = useState("");
  const [reference, setReference] = useState("");
  const [activate, setActivate] = useState(false);
  return (
    <form className="mt-4 space-y-3 rounded-lg border border-line p-3" onSubmit={(event) => {
      event.preventDefault();
      void onSave({ serviceCode, ratePercent: Number(rate), taxTreatmentReference: reference.trim(), activate });
    }}>
      <h4 className="text-sm font-semibold">Add service-specific tax-rate version</h4>
      <label className="block text-xs font-semibold text-muted">Service<select required value={serviceCode} onChange={(e) => setServiceCode(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">{services.map((s) => <option key={s.code} value={s.code}>{s.name} · {s.unit_label}</option>)}</select></label>
      <label className="block text-xs font-semibold text-muted">Tax rate (%)<input required type="number" min="0" max="100" step="0.001" value={rate} onChange={(e) => setRate(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
      <label className="block text-xs font-semibold text-muted">Finance / CA reference<input required minLength={8} maxLength={500} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="GST classification / written CA advice / source reference" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
      <label className="flex items-start gap-2 text-xs text-muted"><input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} className="mt-0.5" />Activate this tax version (only after CA/Finance confirmation)</label>
      <button disabled={saving || !rate || reference.trim().length < 8} className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold disabled:opacity-50">{saving ? "Saving…" : activate ? "Save & activate tax rate" : "Save tax draft"}</button>
    </form>
  );
}

function ServiceCard({
  service, saving, editable, canConfigure, onSaveAvailability, onSaveRate,
}: {
  service: any;
  saving: boolean;
  editable: boolean;
  canConfigure: boolean;
  onSaveAvailability: (data: { serviceCode: string; status: "UNVERIFIED" | "AVAILABLE" | "LIMITED" | "PAUSED"; note: string }) => Promise<void>;
  onSaveRate: (data: RatePayload) => Promise<void>;
}) {
  const [status, setStatus] = useState(service.fulfillment_status as "UNVERIFIED" | "AVAILABLE" | "LIMITED" | "PAUSED");
  const [note, setNote] = useState(service.fulfillment_note ?? "");
  const [editing, setEditing] = useState(false);
  const [base, setBase] = useState(service.base_price_paise == null ? "" : String(Number(service.base_price_paise) / 100));
  const [minimum, setMinimum] = useState(service.minimum_price_paise == null ? "" : String(Number(service.minimum_price_paise) / 100));
  const [vendorCost, setVendorCost] = useState("");
  const [labourCost, setLabourCost] = useState("");
  const [storageCost, setStorageCost] = useState("");
  const [transferCost, setTransferCost] = useState("");
  const [gatewayCost, setGatewayCost] = useState("");
  const [supportCost, setSupportCost] = useState("");
  const [refundCost, setRefundCost] = useState("");
  const [margin, setMargin] = useState(service.target_margin_percent == null ? "" : String(service.target_margin_percent));
  const [source, setSource] = useState("");
  const [activate, setActivate] = useState(false);
  const hasRate = service.base_price_paise !== null && service.base_price_paise !== undefined;
  const price = hasRate ? new Intl.NumberFormat("en-IN", { style: "currency", currency: service.currency || "INR", maximumFractionDigits: 2 }).format(Number(service.base_price_paise) / 100) : null;
  const costComponents = useMemo(() => ({
    vendorPaise: Math.round(Number(vendorCost || "0") * 100),
    labourPaise: Math.round(Number(labourCost || "0") * 100),
    storageBackupPaise: Math.round(Number(storageCost || "0") * 100),
    transferEgressPaise: Math.round(Number(transferCost || "0") * 100),
    paymentGatewayPaise: Math.round(Number(gatewayCost || "0") * 100),
    supportOverheadPaise: Math.round(Number(supportCost || "0") * 100),
    refundExposurePaise: Math.round(Number(refundCost || "0") * 100),
  }), [vendorCost, labourCost, storageCost, transferCost, gatewayCost, supportCost, refundCost]);
  const totalCostPaise = Object.values(costComponents).reduce((sum, amount) => sum + amount, 0);
  const totalCostRupees = totalCostPaise / 100;
  const floor = useMemo(() => {
    const m = Number(margin);
    if (totalCostPaise <= 0 || !margin || m <= 0 || m >= 100) return null;
    return totalCostRupees / (1 - m / 100);
  }, [totalCostPaise, totalCostRupees, margin]);
  return (
    <article className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0"><h3 className="font-semibold">{service.name}</h3><p className="mt-1 text-xs text-muted">{service.code} · {service.category} · {service.pricing_method} / {service.unit_label}</p></div>
        <span className="rounded-full border border-line px-3 py-1 text-xs">{status.replaceAll("_", " ")}</span>
      </div>
      <div className="mt-3 rounded-xl bg-white p-3">
        <p className="text-xs text-muted">Active configured rate</p>
        {hasRate ? <p className="mt-1 text-lg font-semibold">{price}</p> : <p className="mt-1 text-sm font-semibold">No active rate configured</p>}
        <p className="mt-1 text-xs text-muted">Cost basis / target margin: {service.cost_basis_paise != null && service.target_margin_percent != null ? `₹${(Number(service.cost_basis_paise) / 100).toFixed(2)} / ${service.target_margin_percent}%` : "NOT VERIFIED"}</p>
        {service.source_note ? <p className="mt-1 text-xs text-muted">Evidence: {service.source_note}</p> : null}
        {service.version ? <p className="mt-1 text-[11px] text-muted">Rate version {service.version}</p> : null}
        {service.effective_from ? <p className="mt-1 text-[11px] text-muted">Effective from {new Date(service.effective_from).toLocaleDateString("en-IN")}</p> : null}
      </div>

      {canConfigure ? (
        <form className="mt-4 grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2" onSubmit={(event) => {
          event.preventDefault();
          void onSaveRate({
            serviceCode: service.code,
            basePricePaise: Math.round(Number(base) * 100),
            minimumPricePaise: Math.round(Number(minimum || "0") * 100),
            costBasisPaise: totalCostPaise,
            targetMarginPercent: Number(margin || "0"),
            pricingConfig: { unitLabel: service.unit_label, pricingMethod: service.pricing_method, costComponents },
            sourceNote: source.trim(),
            activate,
          });
        }}>
          <div className="sm:col-span-2"><h4 className="text-sm font-semibold">Configure rate version</h4><p className="mt-1 text-xs text-muted">All money values are INR per {service.unit_label}. Save as draft until costs are evidenced and the minimum price is checked.</p></div>
          <label className="text-xs font-semibold text-muted">Customer price (₹)<input required type="number" min="0" step="0.01" value={base} onChange={(e) => setBase(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
          <label className="text-xs font-semibold text-muted">Minimum selling price (₹)<input required type="number" min="0" step="0.01" value={minimum} onChange={(e) => setMinimum(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
          <div className="sm:col-span-2"><p className="text-xs font-semibold text-muted">Delivery cost breakdown per unit (₹)</p><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-muted">Vendor / supplier<input required type="number" min="0" step="0.01" value={vendorCost} onChange={(e) => setVendorCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
            <label className="text-xs text-muted">Labour / operator<input required type="number" min="0" step="0.01" value={labourCost} onChange={(e) => setLabourCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
            <label className="text-xs text-muted">Storage + Primary/Recovery<input required type="number" min="0" step="0.01" value={storageCost} onChange={(e) => setStorageCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
            <label className="text-xs text-muted">Transfer / egress<input required type="number" min="0" step="0.01" value={transferCost} onChange={(e) => setTransferCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
            <label className="text-xs text-muted">Payment gateway<input required type="number" min="0" step="0.01" value={gatewayCost} onChange={(e) => setGatewayCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
            <label className="text-xs text-muted">Support + overhead<input required type="number" min="0" step="0.01" value={supportCost} onChange={(e) => setSupportCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
            <label className="text-xs text-muted">Refund / cancellation exposure<input required type="number" min="0" step="0.01" value={refundCost} onChange={(e) => setRefundCost(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
          </div></div>
          <label className="text-xs font-semibold text-muted">Target gross margin (%)<input required type="number" min="0.01" max="99.99" step="0.01" value={margin} onChange={(e) => setMargin(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
          <div className="sm:col-span-2 rounded-lg bg-white p-3 text-xs text-muted">Total evidenced delivery cost: ₹{totalCostRupees.toFixed(2)} per {service.unit_label}. Calculated minimum price floor: {floor == null ? "Enter a positive cost and margin below 100%." : `₹${floor.toFixed(2)} per ${service.unit_label}`}</div>
          <label className="sm:col-span-2 text-xs font-semibold text-muted">Cost / vendor quote evidence reference<input required minLength={10} maxLength={500} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Vendor quote ID, invoice reference, staff-cost schedule, storage tariff…" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" /></label>
          <label className="sm:col-span-2 flex items-start gap-2 text-xs text-muted"><input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} className="mt-0.5" />Activate this version (server checks cost + margin floor; do not activate until evidence is verified)</label>
          <div className="sm:col-span-2"><button disabled={saving || !base || !minimum || totalCostPaise <= 0 || !margin || source.trim().length < 10} className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold disabled:opacity-50">{saving ? "Saving…" : activate ? "Save & activate rate" : "Save rate draft"}</button></div>
        </form>
      ) : null}

      {editable ? <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
        <label className="text-xs font-semibold text-muted">Fulfilment status
          <select disabled={!editing} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="UNVERIFIED">Not verified</option><option value="AVAILABLE">Available</option><option value="LIMITED">Limited</option><option value="PAUSED">Paused</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Verification note
          <input disabled={!editing} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Capacity, provider, scope or reason" />
        </label>
        <div className="flex gap-2">
          {!editing ? <button type="button" onClick={() => setEditing(true)} className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold">Edit</button> : <>
            <button type="button" disabled={saving || (status !== "UNVERIFIED" && note.trim().length < 10)} onClick={() => void onSaveAvailability({ serviceCode: service.code, status, note }).then(() => setEditing(false)).catch(() => {})} className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold disabled:opacity-50">Save status</button>
            <button type="button" onClick={() => { setStatus(service.fulfillment_status); setNote(service.fulfillment_note ?? ""); setEditing(false); }} className="min-h-10 rounded-full border border-line px-3 text-sm">Cancel</button>
          </>}
        </div>
      </div> : <p className="mt-3 text-xs text-muted">Operational availability changes are restricted to Admin / Super Admin.</p>}
      {service.availability_verified_at ? <p className="mt-2 text-[11px] text-muted">Last verified {new Date(service.availability_verified_at).toLocaleString("en-IN")}</p> : null}
    </article>
  );
}

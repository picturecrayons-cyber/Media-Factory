import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SaveEditActions } from "@/components/bridge/save-edit-actions";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listServiceReadiness, updateServiceAvailability } from "@/lib/bridge/business-enquiries";
import { configureServiceRate, configureTaxRate } from "@/lib/bridge/commercial-admin";

export const Route = createFileRoute("/admin/services")({ component: ServiceReadinessDesk });

function ServiceReadinessDesk() {
  return <RequireBridge allow="internal">{(actor) => <BridgeShell actor={actor} title="Service Readiness"><ServiceBody /></BridgeShell>}</RequireBridge>;
}

function ServiceBody() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["bridge-service-readiness"], queryFn: () => listServiceReadiness(), retry: 1 });
  const update = useMutation({ mutationFn: updateServiceAvailability, onSuccess: () => qc.invalidateQueries({queryKey:["bridge-service-readiness"]}) });
  if (query.isPending) return <p className="text-sm text-muted">Loading service catalogue and rates…</p>;
  if (query.isError || !query.data) return <p role="alert" className="rounded-xl border border-line p-5 text-sm">Service readiness data is unavailable. Confirm the Testing DB migration and Preview database binding.</p>;

  const services = query.data as any[];
  const priced = services.filter((s) => s.base_price_paise !== null && s.base_price_paise !== undefined).length;
  const verified = services.filter((s) => s.fulfillment_status !== "UNVERIFIED").length;
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Commercial readiness</p>
        <h2 className="mt-2 font-display text-2xl font-semibold">Service rates & fulfilment status</h2>
        <p className="mt-2 text-sm leading-7 text-muted">Prices below come from the active service-rate records. Operational availability is a separate Admin verification and remains unverified until a staff member records a decision and note.</p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Metric label="Customer-visible services" value={services.length} />
          <Metric label="With active rate" value={priced} />
          <Metric label="Availability verified" value={verified} />
        </div>
      </section>
      <RateEntryPanel services={services} onDone={() => qc.invalidateQueries({queryKey:["bridge-service-readiness"]})} />
      <div className="space-y-3">
        {services.map((service) => <ServiceCard key={service.code} service={service} saving={update.isPending} onSave={async (data) => { await update.mutateAsync({data}); }} />)}
      </div>
      {update.isError ? <p role="alert" className="text-sm text-accent">Update failed: {update.error instanceof Error ? update.error.message : "Unknown error"}</p> : null}
    </div>
  );
}

function Metric({label,value}:{label:string;value:number}) {
  return <div className="rounded-xl bg-white p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>;
}

function ServiceCard({service,saving,onSave}:{service:any;saving:boolean;onSave:(data:{serviceCode:string;status:"UNVERIFIED"|"AVAILABLE"|"LIMITED"|"PAUSED";note:string})=>Promise<void>}) {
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
        {service.cost_basis_paise ? <p className="mt-1 text-xs text-muted">Cost ₹{(Number(service.cost_basis_paise)/100).toLocaleString("en-IN")}{service.pricing_config?.markupPercent ? ` · markup ${service.pricing_config.markupPercent}%` : " · markup not verified"}</p> : null}
        {service.source_note ? <p className="mt-1 text-xs text-muted">{service.source_note}</p> : null}
        {service.effective_from ? <p className="mt-1 text-[11px] text-muted">Effective from {new Date(service.effective_from).toLocaleDateString("en-IN")}</p> : null}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
        <label className="text-xs font-semibold text-muted">Fulfilment status
          <select disabled={!editing} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="UNVERIFIED">Not verified</option><option value="AVAILABLE">Available</option><option value="LIMITED">Limited</option><option value="PAUSED">Paused</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Verification note
          <input disabled={!editing} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Capacity, provider, scope or reason" />
        </label>
        <SaveEditActions size="sm" editing={editing} saving={saving} saveLabel="Save status" disabled={status !== "UNVERIFIED" && note.trim().length < 10} onEdit={() => setEditing(true)} onSave={() => void onSave({serviceCode:service.code,status,note}).then(() => setEditing(false)).catch(() => {})} />
      </div>
      {service.availability_verified_at ? <p className="mt-2 text-[11px] text-muted">Last verified {new Date(service.availability_verified_at).toLocaleString("en-IN")}</p> : null}
    </article>
  );
}
function RateEntryPanel({services,onDone}:{services:any[];onDone:()=>void}) {
  const [serviceCode,setServiceCode]=useState("");
  const [costRupees,setCostRupees]=useState("");
  const [markup,setMarkup]=useState("150");
  const [minimumRupees,setMinimumRupees]=useState("");
  const [sourceNote,setSourceNote]=useState("");
  const [activate,setActivate]=useState(true);
  const [taxPercent,setTaxPercent]=useState("");
  const [taxNote,setTaxNote]=useState("");
  const [message,setMessage]=useState("");
  const costPaise=Math.round(Number(costRupees)*100);
  const markupPercent=Number(markup);
  const derivedPaise=costPaise>0&&markupPercent>=100&&markupPercent<=200?Math.ceil(costPaise*(100+markupPercent)/100):null;
  const rateMutation=useMutation({mutationFn:configureServiceRate,onSuccess:(r:any)=>{setMessage(`Rate saved${r.active?" and active":" (draft)"}: selling price ₹${(r.basePricePaise/100).toLocaleString("en-IN")} ex-GST.`);onDone();},onError:(e)=>setMessage(e instanceof Error?e.message:"Rate save failed")});
  const taxMutation=useMutation({mutationFn:configureTaxRate,onSuccess:()=>setMessage("GST rate saved and active. Quotes add GST on top of the ex-GST price."),onError:(e)=>setMessage(e instanceof Error?e.message:"Tax save failed")});
  const inputClass="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg";
  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-accent">Sales activation</p>
      <h2 className="mt-2 font-display text-2xl font-semibold">Set cost, markup and GST</h2>
      <p className="mt-2 text-sm leading-7 text-muted">Selling price is derived from your recorded cost plus 100%-200% markup, ex-GST. A service can be quoted only when its rate is active, GST is active, and fulfilment below is marked Available with a verification note. No price is invented here — enter the real cost.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-semibold text-muted">Service
          <select value={serviceCode} onChange={(e)=>setServiceCode(e.target.value)} className={inputClass}>
            <option value="">Choose service…</option>
            {services.map((s)=><option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Real cost per unit (₹, ex-GST)
          <input inputMode="decimal" value={costRupees} onChange={(e)=>setCostRupees(e.target.value)} className={inputClass} placeholder="e.g. 5000" />
        </label>
        <label className="text-xs font-semibold text-muted">Markup on cost % (100-200)
          <input inputMode="decimal" value={markup} onChange={(e)=>setMarkup(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs font-semibold text-muted">Minimum charge ₹ (optional)
          <input inputMode="decimal" value={minimumRupees} onChange={(e)=>setMinimumRupees(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs font-semibold text-muted sm:col-span-2">Cost evidence note (required to activate)
          <input value={sourceNote} onChange={(e)=>setSourceNote(e.target.value)} maxLength={500} className={inputClass} placeholder="Vendor quote / internal cost reference" />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-white px-3 py-2 text-sm font-semibold">{derivedPaise?`Selling price ₹${(derivedPaise/100).toLocaleString("en-IN")} ex-GST`:"Enter cost + markup 100-200 to see selling price"}</span>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={activate} onChange={(e)=>setActivate(e.target.checked)} /> Activate rate</label>
        <button type="button" disabled={!serviceCode||!derivedPaise||rateMutation.isPending||(activate&&sourceNote.trim().length<10)} onClick={()=>rateMutation.mutate({data:{serviceCode,costBasisPaise:costPaise,markupPercent,minimumPricePaise:minimumRupees?Math.round(Number(minimumRupees)*100):undefined,sourceNote,activate,pricingConfig:{}}})} className="inline-flex min-h-11 items-center rounded-full bg-fg px-5 text-sm font-semibold text-bg disabled:opacity-50">Save rate</button>
      </div>
      <div className="mt-6 grid gap-3 border-t border-line pt-5 sm:grid-cols-3">
        <label className="text-xs font-semibold text-muted">GST rate % (verified)
          <input inputMode="decimal" value={taxPercent} onChange={(e)=>setTaxPercent(e.target.value)} className={inputClass} placeholder="e.g. 18" />
        </label>
        <label className="text-xs font-semibold text-muted">GST verification note
          <input value={taxNote} onChange={(e)=>setTaxNote(e.target.value)} maxLength={500} className={inputClass} placeholder="CA / GST registration reference" />
        </label>
        <div className="flex items-end"><button type="button" disabled={taxPercent===""||taxNote.trim().length<10||taxMutation.isPending} onClick={()=>taxMutation.mutate({data:{ratePercent:Number(taxPercent),sourceNote:taxNote,activate:true}})} className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold disabled:opacity-50">Activate GST rate</button></div>
      </div>
      {message?<p role="status" className="mt-4 rounded-xl bg-white p-3 text-sm">{message}</p>:null}
    </section>
  );
}


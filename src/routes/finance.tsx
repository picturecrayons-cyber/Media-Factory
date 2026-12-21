import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { hasPermission } from "@/lib/bridge/rbac";
import { configureServiceRate, configureSettlementRule, getFinanceConfiguration } from "@/lib/bridge/commercial-admin";
import { getCommercialFinancialSummary } from "@/lib/bridge/service-revenue";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/finance" as any)({ component: FinanceRoute });

function FinanceRoute() {
  return (
    <RequireBridge allow="internal">
      {(actor) => {
        if (!hasPermission(actor, "finance.read")) {
          return <BridgeShell actor={actor} title="Finance"><p role="alert" className="text-sm text-muted">Finance access is restricted to authorised Finance and Super Admin accounts.</p></BridgeShell>;
        }
        return <BridgeShell actor={actor} title="Finance"><FinanceDesk actor={actor} /></BridgeShell>;
      }}
    </RequireBridge>
  );
}

function money(paise: number | null | undefined) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(paise ?? 0) / 100);
}

function FinanceDesk({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const canConfigure = hasPermission(actor, "finance.configure");
  const config = useQuery({ queryKey: ["finance-configuration"], queryFn: () => getFinanceConfiguration(), retry: false });
  const summary = useQuery({ queryKey: ["finance-summary"], queryFn: () => getCommercialFinancialSummary(), retry: false });

  const [serviceCode, setServiceCode] = useState("");
  const [basePrice, setBasePrice] = useState("");
  const [minimumPrice, setMinimumPrice] = useState("0");
  const [costBasis, setCostBasis] = useState("0");
  const [margin, setMargin] = useState("");
  const [sourceNote, setSourceNote] = useState("");
  const [activateRate, setActivateRate] = useState(false);
  const [beneficiaryType, setBeneficiaryType] = useState<"CREATOR"|"RIGHTS_HOLDER"|"INVESTOR"|"DISTRIBUTOR"|"PARTNER"|"BRIDGE">("BRIDGE");
  const [basis, setBasis] = useState<"REVENUE"|"NET_AFTER_TAX"|"NET_AFTER_COSTS">("REVENUE");
  const [percentage, setPercentage] = useState("0");
  const [activateSettlement, setActivateSettlement] = useState(false);

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["finance-configuration"] }),
      qc.invalidateQueries({ queryKey: ["finance-summary"] }),
    ]);
  };

  const rateMutation = useMutation({
    mutationFn: () => configureServiceRate({ data: {
      serviceCode,
      basePricePaise: Math.round(Number(basePrice) * 100),
      minimumPricePaise: Math.round(Number(minimumPrice || "0") * 100),
      costBasisPaise: Math.round(Number(costBasis || "0") * 100),
      ...(margin.trim() ? { targetMarginPercent: Number(margin) } : {}),
      pricingConfig: {},
      sourceNote: sourceNote.trim(),
      activate: activateRate,
    }}),
    onSuccess: refresh,
  });

  const settlementMutation = useMutation({
    mutationFn: () => configureSettlementRule({ data: {
      beneficiaryType,
      basis,
      percentageBps: Math.round(Number(percentage) * 100),
      activate: activateSettlement,
    }}),
    onSuccess: refresh,
  });

  if (config.isPending || summary.isPending) return <p className="text-sm text-muted">Loading Finance records…</p>;
  if (config.isError || !config.data || summary.isError || !summary.data) {
    return <p role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">Finance data could not be loaded. Verify the authenticated Preview PostgreSQL connection and Testing schema.</p>;
  }

  const services = config.data.services as any[];
  const taxRates = config.data.taxRates as any[];
  const settlementRules = config.data.settlementRules as any[];
  const activeRates = services.filter((s) => s.rate_id);
  const taxClassified = taxRates.filter((t) => t.tax_category && t.supply_type && t.jurisdiction && t.verification_status === "VERIFIED");

  return (
    <div className="space-y-6">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Financial summary">
        {[
          ["Revenue", summary.data.revenuePaise],
          ["Tax recorded", summary.data.taxPaise],
          ["Operating costs", summary.data.operatingCostsPaise],
          ["Net profit after Bridge share", summary.data.netProfitAfterBridgeSharePaise],
        ].map(([label, value]) => (
          <article key={String(label)} className="rounded-xl border border-line bg-surface p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-2 text-xl font-semibold tabular-nums">{money(Number(value))}</p>
          </article>
        ))}
      </section>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        <div>
          <h2 className="font-display text-lg font-semibold">Service pricing</h2>
          <p className="mt-1 text-sm text-muted">Create a versioned rate. New rates are inactive unless Finance explicitly activates them.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-semibold text-muted">Service
            <select value={serviceCode} onChange={(e) => setServiceCode(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg">
              <option value="">Select service</option>
              {services.map((s) => <option key={s.code} value={s.code}>{s.name} · {s.code}</option>)}
            </select>
          </label>
          <MoneyInput label="Base price (₹)" value={basePrice} onChange={setBasePrice} />
          <MoneyInput label="Minimum price (₹)" value={minimumPrice} onChange={setMinimumPrice} />
          <MoneyInput label="Cost basis (₹)" value={costBasis} onChange={setCostBasis} />
          <label className="text-xs font-semibold text-muted">Target margin (%) — optional
            <input type="number" min="0" max="100" step="0.01" value={margin} onChange={(e) => setMargin(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg" />
          </label>
          <label className="text-xs font-semibold text-muted">Pricing evidence / source note
            <input value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} maxLength={500} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg" placeholder="Supplier quote, approved rate card, cost evidence…" />
          </label>
        </div>
        <label className="flex items-start gap-2 text-sm text-muted">
          <input type="checkbox" checked={activateRate} onChange={(e) => setActivateRate(e.target.checked)} />
          Activate this version now. Leave unchecked to save an inactive draft rate.
        </label>
        <Button type="button" disabled={!canConfigure || rateMutation.isPending || !serviceCode || !basePrice.trim() || !Number.isFinite(Number(basePrice)) || Number(basePrice) < 0 || !sourceNote.trim()} onClick={() => rateMutation.mutate()}>
          {rateMutation.isPending ? "Saving rate…" : "Save service rate"}
        </Button>
        {rateMutation.isError ? <p role="alert" className="text-sm text-accent">{rateMutation.error instanceof Error ? rateMutation.error.message : "Rate save failed"}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-xs">
            <thead><tr className="border-b border-line text-muted"><th className="p-2">Service</th><th className="p-2">Active rate</th><th className="p-2">Cost basis</th><th className="p-2">Margin target</th><th className="p-2">Fulfilment</th></tr></thead>
            <tbody>{services.map((s) => <tr key={s.code} className="border-b border-line/60"><td className="p-2">{s.name}</td><td className="p-2">{s.rate_id ? money(s.base_price_paise) : "Not configured"}</td><td className="p-2">{s.rate_id ? money(s.cost_basis_paise) : "—"}</td><td className="p-2">{s.target_margin_percent == null ? "—" : s.target_margin_percent + "%"}</td><td className="p-2">{s.fulfillment_status}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="text-xs text-muted">{activeRates.length} of {services.length} customer-visible services have an active rate. Fulfilment verification remains a separate Admin decision.</p>
      </section>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        <div><h2 className="font-display text-lg font-semibold">Tax applicability</h2><p className="mt-1 text-sm text-muted">A percentage alone cannot determine whether tax applies to a service.</p></div>
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <strong>Tax configuration blocked — classification schema required.</strong>
          <p className="mt-1 text-muted">The current database has no verified tax category, supply type, jurisdiction or Finance verification status. Existing percentage-only rows are not used for new quotes. No tax rate can be activated until these fields and the applicable tax rules are formally configured.</p>
        </div>
        <p className="text-xs text-muted">{taxClassified.length} verified applicable tax rows · {taxRates.length} total tax rows.</p>
      </section>

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
        <div><h2 className="font-display text-lg font-semibold">Settlement rules</h2><p className="mt-1 text-sm text-muted">Create versioned revenue-sharing rules. No rule is activated unless the checkbox is selected.</p></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-semibold text-muted">Beneficiary
            <select value={beneficiaryType} onChange={(e) => setBeneficiaryType(e.target.value as typeof beneficiaryType)} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg">
              {["CREATOR","RIGHTS_HOLDER","INVESTOR","DISTRIBUTOR","PARTNER","BRIDGE"].map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">Calculation basis
            <select value={basis} onChange={(e) => setBasis(e.target.value as typeof basis)} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg">
              <option value="REVENUE">Revenue</option><option value="NET_AFTER_TAX">Net after tax</option><option value="NET_AFTER_COSTS">Net after costs</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">Percentage (%)
            <input type="number" min="0" max="100" step="0.01" value={percentage} onChange={(e) => setPercentage(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg" />
          </label>
        </div>
        <label className="flex items-start gap-2 text-sm text-muted"><input type="checkbox" checked={activateSettlement} onChange={(e) => setActivateSettlement(e.target.checked)} /> Activate this settlement rule now.</label>
        <Button type="button" disabled={!canConfigure || settlementMutation.isPending || !Number.isFinite(Number(percentage)) || Number(percentage) < 0 || Number(percentage) > 100} onClick={() => settlementMutation.mutate()}>
          {settlementMutation.isPending ? "Saving rule…" : "Save settlement rule"}
        </Button>
        {settlementMutation.isError ? <p role="alert" className="text-sm text-accent">{settlementMutation.error instanceof Error ? settlementMutation.error.message : "Settlement save failed"}</p> : null}
        <div className="space-y-2">
          {settlementRules.length ? settlementRules.map((r) => <div key={r.id} className="flex flex-wrap justify-between gap-2 border-t border-line pt-2 text-xs"><span>{r.beneficiary_type} · {r.basis} · {r.title_id ? "Title-specific" : "Global"}</span><strong>{r.percentage_bps == null ? money(r.fixed_amount_paise) : (Number(r.percentage_bps) / 100) + "%"} · {r.active ? "Active" : "Inactive"}</strong></div>) : <p className="text-xs text-muted">No settlement rules configured.</p>}
        </div>
      </section>
      <Button type="button" variant="outline" onClick={() => void refresh()}>Refresh Finance data</Button>
    </div>
  );
}

function MoneyInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="text-xs font-semibold text-muted">{label}
    <input type="number" min="0" step="0.01" value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-fg" />
  </label>;
}

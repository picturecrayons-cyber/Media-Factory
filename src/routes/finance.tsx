import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { hasPermission } from "@/lib/bridge/rbac";
import { configureServiceRate, configureTaxRate, getCommercialAdminSnapshot } from "@/lib/bridge/commercial-admin";
import { getCommercialFinancialSummary } from "@/lib/bridge/service-revenue";

export const Route = createFileRoute("/finance")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: FinanceControlPlane,
});

function money(paise: number | null | undefined) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(paise ?? 0) / 100);
}

function FinanceControlPlane() {
  return (
    <RequireBridge allow="internal">
      {(actor) => (
        <BridgeShell actor={actor} title="Service Revenue Engine">
          <FinanceBody canConfigure={hasPermission(actor, "finance.configure")} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function FinanceBody({ canConfigure }: { canConfigure: boolean }) {
  const qc = useQueryClient();
  const snapshot = useQuery({
    queryKey: ["commercial-admin-snapshot"],
    queryFn: () => getCommercialAdminSnapshot(),
    retry: 1,
  });
  const financials = useQuery({
    queryKey: ["commercial-financial-summary"],
    queryFn: () => getCommercialFinancialSummary(),
    retry: 1,
  });
  const [serviceCode, setServiceCode] = useState("");
  const [basePrice, setBasePrice] = useState("");
  const [minimumPrice, setMinimumPrice] = useState("");
  const [costBasis, setCostBasis] = useState("");
  const [targetMargin, setTargetMargin] = useState("");
  const [sourceNote, setSourceNote] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [activateRate, setActivateRate] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const rateMutation = useMutation({
    mutationFn: () => configureServiceRate({
      data: {
        serviceCode,
        basePricePaise: Math.round(Number(basePrice) * 100),
        minimumPricePaise: minimumPrice === "" ? undefined : Math.round(Number(minimumPrice) * 100),
        costBasisPaise: costBasis === "" ? undefined : Math.round(Number(costBasis) * 100),
        targetMarginPercent: targetMargin === "" ? undefined : Number(targetMargin),
        sourceNote,
        activate: activateRate,
        pricingConfig: {},
      },
    }),
    onSuccess: () => {
      setNotice("Rate card saved. The active rate will be used for new quotes.");
      setBasePrice("");
      setMinimumPrice("");
      setCostBasis("");
      setTargetMargin("");
      setSourceNote("");
      void qc.invalidateQueries({ queryKey: ["commercial-admin-snapshot"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not save rate card."),
  });

  const taxMutation = useMutation({
    mutationFn: () => configureTaxRate({ data: { ratePercent: Number(taxRate), activate: true } }),
    onSuccess: () => {
      setNotice("Tax rate saved and activated. Confirm the applicable GST treatment before using customer quotes.");
      void qc.invalidateQueries({ queryKey: ["commercial-admin-snapshot"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Could not save tax rate."),
  });

  function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    if (!serviceCode || !Number.isFinite(Number(basePrice)) || Number(basePrice) < 0) {
      setNotice("Select a service and enter a valid base price.");
      return;
    }
    if (costBasis !== "" && (!Number.isFinite(Number(costBasis)) || Number(costBasis) < 0)) {
      setNotice("Enter a valid cost basis.");
      return;
    }
    rateMutation.mutate();
  }

  function saveTax(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    const value = Number(taxRate);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      setNotice("Enter a tax percentage between 0 and 100.");
      return;
    }
    taxMutation.mutate();
  }

  if (snapshot.isPending) return <p className="text-sm text-muted">Loading commercial controls…</p>;
  if (snapshot.isError) return <p role="alert" className="text-sm text-accent">Commercial data is unavailable. No rates or revenue figures are assumed.</p>;

  const data = snapshot.data;
  const counts = data.counts;
  const unpriced = data.services.filter((service) => service.active && service.customer_visible && !service.rate_id).length;

  return (
    <div className="space-y-7">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Finance control plane</p>
        <h2 className="font-display text-2xl font-semibold">Commercial readiness</h2>
        <p className="max-w-3xl text-sm text-muted">
          Configure real cost-backed prices before customer quotes become payable. No production prices or tax rates are pre-filled.
        </p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Service catalogue" value={data.services.length} />
        <Metric label="Active rate cards" value={counts.active_rates} />
        <Metric label="Unpriced visible services" value={unpriced} />
        <Metric label="Paid service orders" value={counts.paid_orders} />
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Quotes" value={counts.quotes} />
        <Metric label="Orders" value={counts.orders} />
        <Metric label="Invoices" value={counts.invoices} />
        <Metric label="Ledger entries" value={counts.ledger_entries} />
      </section>

      {financials.data ? (
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h3 className="mb-3 font-semibold">Financial ledger summary</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Gross service revenue" value={money(financials.data.revenuePaise)} />
            <Metric label="Refunds" value={money(financials.data.refundsPaise)} />
            <Metric label="Payment fees" value={money(financials.data.paymentFeesPaise)} />
            <Metric label="Net after costs & shares" value={money(financials.data.netProfitAfterBridgeSharePaise)} />
          </div>
        </section>
      ) : financials.isError ? (
        <p role="alert" className="text-sm text-accent">Financial ledger summary unavailable.</p>
      ) : null}

      {notice ? <p role="status" className="rounded-lg border border-line bg-surface px-4 py-3 text-sm">{notice}</p> : null}

      {canConfigure ? (
        <section className="grid gap-5 xl:grid-cols-2">
          <form onSubmit={saveRate} className="space-y-4 rounded-2xl border border-line bg-surface p-5">
            <div>
              <h3 className="font-semibold">Configure service rate card</h3>
              <p className="mt-1 text-xs text-muted">Each rate is versioned. Activating a new rate closes the previous active rate for that service.</p>
            </div>
            <label className="block space-y-1 text-sm">
              <span>Service</span>
              <select required value={serviceCode} onChange={(e) => setServiceCode(e.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2">
                <option value="">Choose a service</option>
                {data.services.filter((service) => service.active).map((service) => (
                  <option key={service.code} value={service.code}>{service.name} · {service.code}</option>
                ))}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <MoneyInput label="Customer price (₹)" value={basePrice} onChange={setBasePrice} required />
              <MoneyInput label="Minimum price (₹)" value={minimumPrice} onChange={setMinimumPrice} />
              <MoneyInput label="Cost basis (₹)" value={costBasis} onChange={setCostBasis} />
              <label className="block space-y-1 text-sm">
                <span>Target margin (%)</span>
                <input type="number" min="0" max="100" step="0.01" value={targetMargin} onChange={(e) => setTargetMargin(e.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2" />
              </label>
            </div>
            <label className="block space-y-1 text-sm">
              <span>Pricing evidence / internal note</span>
              <input value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} maxLength={500} className="w-full rounded-lg border border-line bg-bg px-3 py-2" placeholder="Supplier quote, internal cost sheet, approval reference" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={activateRate} onChange={(e) => setActivateRate(e.target.checked)} />
              Activate this version for new quotes
            </label>
            <Button type="submit" disabled={rateMutation.isPending}>{rateMutation.isPending ? "Saving…" : "Save rate card"}</Button>
          </form>

          <form onSubmit={saveTax} className="space-y-4 rounded-2xl border border-line bg-surface p-5">
            <div>
              <h3 className="font-semibold">Configure tax rate</h3>
              <p className="mt-1 text-xs text-muted">Enter the rate approved for the relevant service classification. The application does not assume a GST rate.</p>
            </div>
            <label className="block space-y-1 text-sm">
              <span>Tax rate (%)</span>
              <input required type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2" placeholder="Enter approved rate" />
            </label>
            <p className="text-xs text-muted">Currently active: {data.taxRate ? data.taxRate.rate_percent + "%" : "Not configured"}</p>
            <Button type="submit" disabled={taxMutation.isPending}>{taxMutation.isPending ? "Saving…" : "Save & activate tax rate"}</Button>
          </form>
        </section>
      ) : (
        <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">
          Read-only finance access. Only users with the explicit finance configuration permission can change prices or tax settings.
        </p>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="font-semibold">Service rate card coverage</h3>
            <p className="text-xs text-muted">Current Production rate status for all service definitions.</p>
          </div>
          <span className="text-xs text-muted">{data.services.filter((service) => service.rate_id).length} / {data.services.length} priced</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-surface text-xs text-muted">
              <tr><th className="px-3 py-3">Service</th><th className="px-3 py-3">Category</th><th className="px-3 py-3">Pricing unit</th><th className="px-3 py-3">Customer price</th><th className="px-3 py-3">Cost basis</th><th className="px-3 py-3">Status</th></tr>
            </thead>
            <tbody>
              {data.services.map((service) => (
                <tr key={service.code} className="border-t border-line">
                  <td className="px-3 py-3"><div className="font-medium">{service.name}</div><div className="text-xs text-muted">{service.code}</div></td>
                  <td className="px-3 py-3">{service.category}</td>
                  <td className="px-3 py-3">{service.unit_label}</td>
                  <td className="px-3 py-3 tabular-nums">{service.rate_id ? money(service.base_price_paise) : "Not configured"}</td>
                  <td className="px-3 py-3 tabular-nums">{service.rate_id ? money(service.cost_basis_paise) : "—"}</td>
                  <td className="px-3 py-3">{service.rate_id ? "Priced" : service.customer_visible ? "Needs rate" : "Internal / hidden"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function MoneyInput({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  return (
    <label className="block space-y-1 text-sm">
      <span>{label}</span>
      <input type="number" min="0" step="0.01" required={required} value={value} onChange={(e) => onChange(e.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2" />
    </label>
  );
}

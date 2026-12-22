import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  configureServiceRate,
  configureTaxRate,
  listCommercialRateCard,
} from "@/lib/bridge/commercial-admin";
import { getCommercialFinancialSummary, getFinanceServiceOrdersForCosting, recordServiceActualCost } from "@/lib/bridge/service-revenue";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";

type RateHistoryRow = {
  serviceCode: string;
  version: number;
  currency: string;
  basePricePaise: number | null;
  minimumPricePaise: number | null;
  costBasisPaise: number | null;
  targetMarginPercent: number | null;
  sourceNote: string | null;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
};

type RateService = {
  code: string;
  name: string;
  category: string;
  classification: string;
  pricing_method: string;
  unit_label: string;
  customer_visible: boolean;
  fulfillment_status: string;
  currency: string | null;
  base_price_paise: number | null;
  minimum_price_paise: number | null;
  cost_basis_paise: number | null;
  target_margin_percent: number | null;
  source_note: string | null;
  version: number | null;
  rate_active: boolean | null;
  active_version: number | null;
};

function money(paise: number | null | undefined) {
  if (paise === null || paise === undefined) return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(paise) / 100);
}

export function CommercialPricingDesk() {
  const queryClient = useQueryClient();
  const rateCard = useQuery({ queryKey: ["bridge-commercial-rate-card"], queryFn: () => listCommercialRateCard(), retry: 1 });
  const financials = useQuery({ queryKey: ["bridge-commercial-financial-summary"], queryFn: () => getCommercialFinancialSummary(), retry: 1 });
  const storyConceptPricing = useQuery({ queryKey: ["bridge-story-concept-server-price"], queryFn: () => getStoryConceptAccess(), retry: 1 });
  const [taxPercent, setTaxPercent] = useState("");
  const costingQueue = useQuery({ queryKey: ["bridge-finance-service-orders-costing"], queryFn: () => getFinanceServiceOrdersForCosting(), retry: 1 });
  const costMutation = useMutation({
    mutationFn: (data: { orderId: string; serviceCode: string | null; costType: "INTERNAL_COST" | "PASS_THROUGH" | "PAYMENT_PROCESSING"; amountPaise: number; vendorReference: string | null; evidence: Record<string, unknown>; idempotencyKey: string }) =>
      recordServiceActualCost({ data }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["bridge-finance-service-orders-costing"] }),
        queryClient.invalidateQueries({ queryKey: ["bridge-commercial-financial-summary"] }),
      ]);
    },
  });
  const rateMutation = useMutation({
    mutationFn: (input: { serviceCode: string; basePricePaise: number; minimumPricePaise?: number; costBasisPaise?: number; targetMarginPercent?: number; sourceNote: string; activate: boolean }) =>
      configureServiceRate({ data: { ...input, pricingConfig: {} } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["bridge-commercial-rate-card"] }),
        queryClient.invalidateQueries({ queryKey: ["bridge-customer-revenue-rates"] }),
      ]);
    },
  });
  const taxMutation = useMutation({
    mutationFn: (ratePercent: number) => configureTaxRate({ data: { ratePercent, activate: true } }),
    onSuccess: async () => {
      setTaxPercent("");
      await queryClient.invalidateQueries({ queryKey: ["bridge-commercial-rate-card"] });
    },
  });

  if (rateCard.isPending) return <p className="text-sm text-muted">Loading Finance rate card…</p>;
  if (rateCard.isError || !rateCard.data) return <p role="alert" className="rounded-xl border border-line p-4 text-sm">Finance rate card is unavailable. Confirm the Testing database migration and Preview binding.</p>;

  const services = rateCard.data.services as RateService[];
  const configured = services.filter((service) => service.active_version !== null).length;
  const activeTax = rateCard.data.activeTaxRate;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finance · confidential</p>
        <h2 className="mt-2 font-display text-2xl font-semibold">Central service pricing</h2>
        <p className="mt-2 text-sm leading-7 text-muted">One rate card for all Bridge dashboards. Rates are versioned centrally. Customer-visible prices are returned separately; vendor costs, margin and pricing configuration stay on this Finance-only screen.</p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Metric label="Active catalogue services" value={services.length} />
          <Metric label="With active customer rate" value={configured} />
          <Metric label="Active tax rate" value={activeTax ? `${activeTax.ratePercent}%` : "Not configured"} />
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-semibold">Tax configuration</h3>
            <p className="mt-1 text-sm text-muted">The existing quote engine supports one active INR tax percentage for all service quote lines, not per-service GST/HSN classes. Do not activate a blanket rate unless Finance has verified that the same treatment applies to every service currently quoted. Use separate legal/tax review before enabling different tax classes.</p>
          </div>
          <span className="rounded-full border border-line px-3 py-1 text-xs">{activeTax ? `Active ${activeTax.ratePercent}%` : "No active rate"}</span>
        </div>
        <form className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(event) => { event.preventDefault(); const value = Number(taxPercent); if (taxPercent.trim() && Number.isFinite(value) && value >= 0 && value <= 100) taxMutation.mutate(value); }}>
          <label className="text-xs font-semibold text-muted">Verified tax rate (%)
            <input type="number" min="0" max="100" step="0.001" value={taxPercent} onChange={(event) => setTaxPercent(event.target.value)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg sm:w-48" placeholder="Not pre-filled" />
          </label>
          <button type="submit" disabled={!taxPercent.trim() || taxMutation.isPending} className="min-h-10 rounded-lg border border-line px-4 text-sm font-semibold disabled:opacity-50">{taxMutation.isPending ? "Saving…" : "Save & activate tax rate"}</button>
        </form>
        {taxMutation.isError ? <p role="alert" className="mt-2 text-sm text-accent">{taxMutation.error instanceof Error ? taxMutation.error.message : "Tax configuration failed."}</p> : null}
        {rateCard.data.taxRateHistory.length ? (
          <details className="mt-4 rounded-xl border border-line bg-white p-3">
            <summary className="cursor-pointer text-sm font-semibold">Tax rate history ({rateCard.data.taxRateHistory.length})</summary>
            <div className="mt-3 space-y-2">
              {rateCard.data.taxRateHistory.map((rate) => (
                <div key={rate.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-sm">
                  <span>{rate.ratePercent}% · {rate.active ? "Active" : "Inactive"}</span>
                  <span className="text-xs text-muted">Effective {new Date(rate.effectiveFrom).toLocaleDateString("en-IN")} · Created {new Date(rate.createdAt).toLocaleDateString("en-IN")}</span>
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Existing separate pricing flow</p>
        <h3 className="mt-2 font-display text-xl font-semibold">Story / Concept submission</h3>
        {storyConceptPricing.isPending ? <p className="mt-2 text-sm text-muted">Loading server-controlled creator price…</p> : storyConceptPricing.isError || !storyConceptPricing.data ? (
          <p role="status" className="mt-2 text-sm text-muted">The existing Story / Concept fee could not be read.</p>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted">Independent Creator submission fee</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{storyConceptPricing.data.enabled ? storyConceptPricing.data.feeLabel : "Submissions disabled"}</p>
              <p className="mt-1 text-xs text-muted">Studio submission remains free. This amount is read from the existing server-controlled fee configuration and is not duplicated in the service rate table.</p>
            </div>
            <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">Existing credit workflow</span>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="font-display text-xl font-semibold">Service rate card</h3>
          <p className="mt-1 text-sm text-muted">Enter the documented delivery-cost basis per unit and target margin. The server calculates the minimum selling-price floor and rejects activation below that floor. Finance must check the supporting evidence before activation; the reference note is not an independent verification. Saving a draft does not publish a customer price.</p>
        </div>
        {services.map((service) => (
          <RateEditor
            key={service.code}
            service={service}
            history={rateCard.data.rateHistory.filter((entry) => entry.serviceCode === service.code)}
            saving={rateMutation.isPending}
            onSave={(input) => rateMutation.mutate(input)}
          />
        ))}
        {rateMutation.isError ? <p role="alert" className="rounded-xl border border-line p-3 text-sm text-accent">{rateMutation.error instanceof Error ? rateMutation.error.message : "Rate save failed."}</p> : null}
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-display text-xl font-semibold">Actual delivery costs</h3>
        <p className="mt-1 text-sm text-muted">Record vendor, staff/labour, storage, transfer and payment costs against an existing order, with a supporting evidence reference. Each cost entry is idempotent and appears in the central financial ledger.</p>
        {costingQueue.isPending ? <p className="mt-3 text-sm text-muted">Loading service orders…</p> : costingQueue.isError ? (
          <p role="alert" className="mt-3 text-sm text-muted">Service orders could not be loaded.</p>
        ) : costingQueue.data?.length ? (
          <div className="mt-3 space-y-3">
            {costingQueue.data.map((order) => (
              <ActualCostOrder key={order.orderId} order={order} services={services} saving={costMutation.isPending}
                onSave={(data) => costMutation.mutateAsync(data)} />
            ))}
          </div>
        ) : <p className="mt-3 text-sm text-muted">No service orders have been issued yet. Actual costs can be entered here after a customer quote becomes an order.</p>}
        {costMutation.isError ? <p role="alert" className="mt-3 text-sm text-accent">{costMutation.error instanceof Error ? costMutation.error.message : "Actual cost could not be recorded."}</p> : null}
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-display text-xl font-semibold">Commercial performance</h3>
        {financials.isPending ? <p className="mt-2 text-sm text-muted">Loading financial ledger…</p> : financials.isError || !financials.data ? (
          <p role="alert" className="mt-2 text-sm text-muted">Financial summary is not available.</p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <MoneyMetric label="Collected revenue ledger" value={financials.data.revenuePaise} />
              <MoneyMetric label="Refunds" value={financials.data.refundsPaise} />
              <MoneyMetric label="Tax" value={financials.data.taxPaise} />
              <MoneyMetric label="Payment fees" value={financials.data.paymentFeesPaise} />
              <MoneyMetric label="Operating costs" value={financials.data.operatingCostsPaise} />
              <MoneyMetric label="Pass-through costs" value={financials.data.passThroughCostsPaise} />
              <MoneyMetric label="Net profit before Bridge share" value={financials.data.netProfitBeforeBridgeSharePaise} />
              <MoneyMetric label="Net profit after Bridge share" value={financials.data.netProfitAfterBridgeSharePaise} />
              <MoneyMetric label="Story / Concept gross captured (separate)" value={financials.data.storyConceptGrossCapturedPaise} />
              <MoneyMetric label="Story / Concept refunds" value={financials.data.storyConceptRefundsPaise} />
              <MoneyMetric label="Story / Concept chargebacks" value={financials.data.storyConceptChargebacksPaise} />
              <MoneyMetric label="Story / Concept net captured" value={financials.data.storyConceptRevenuePaise} />
              <Metric label="Story / Concept captured payments" value={financials.data.storyConceptCapturedPayments} />
            </div>
            <div className="mt-5">
              <h4 className="font-semibold">Revenue and cost by service line</h4>
              {(financials.data.serviceBreakdown ?? []).length ? (
                <div className="mt-2 overflow-x-auto rounded-xl border border-line">
                  <table className="w-full min-w-[1080px] text-left text-sm">
                    <thead className="bg-white text-xs text-muted">
                      <tr>
                        <th className="px-3 py-2">Service</th>
                        <th className="px-3 py-2 text-right">Revenue</th>
                        <th className="px-3 py-2 text-right">Refunds</th>
                        <th className="px-3 py-2 text-right">Chargebacks</th>
                        <th className="px-3 py-2 text-right">Tax</th>
                        <th className="px-3 py-2 text-right">Payment fees</th>
                        <th className="px-3 py-2 text-right">Direct costs</th>
                        <th className="px-3 py-2 text-right">Pass-through</th>
                        <th className="px-3 py-2 text-right">Gross profit</th>
                        <th className="px-3 py-2 text-right">Margin</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financials.data.serviceBreakdown.map((row) => (
                        <tr key={row.serviceCode} className="border-t border-line">
                          <td className="px-3 py-2 font-medium">{row.serviceName}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.revenuePaise)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.refundsPaise)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.chargebacksPaise)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.taxPaise)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.paymentFeesPaise)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.operatingCostsPaise)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(row.passThroughCostsPaise)}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            {money(row.grossProfitPaise)}
                            {row.grossProfitPaise < 0 ? <span className="ml-2 rounded-full border border-red-300 px-2 py-0.5 text-[10px] font-bold text-red-700">LOSS</span> : null}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{row.grossMarginPercent === null ? "—" : `${row.grossMarginPercent}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="mt-2 text-sm text-muted">No service-coded ledger entries have been recorded yet.</p>}
            </div>
            <p className="mt-3 text-xs text-muted">Story / Concept payments are shown separately because their existing credit workflow is not part of the service-order ledger. The displayed service-order net-profit figures exclude Story / Concept receipts and any related direct costs; do not combine them until those costs are separately recorded. Ledger figures may be incomplete while vendor costs, settlements or payments remain unrecorded.</p>
          </>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return <div className="rounded-xl bg-white p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>;
}

function MoneyMetric({ label, value }: { label: string; value: number }) {
  return <Metric label={label} value={money(value)} />;
}

function RateEditor({ service, history, saving, onSave }: {
  service: RateService;
  history: RateHistoryRow[];
  saving: boolean;
  onSave: (input: { serviceCode: string; basePricePaise: number; minimumPricePaise?: number; costBasisPaise?: number; targetMarginPercent?: number; sourceNote: string; activate: boolean }) => void;
}) {
  const [basePrice, setBasePrice] = useState(service.base_price_paise === null ? "" : String(service.base_price_paise / 100));
  const [minimumPrice, setMinimumPrice] = useState(service.minimum_price_paise === null ? "" : String(service.minimum_price_paise / 100));
  const [costBasis, setCostBasis] = useState(service.cost_basis_paise === null ? "" : String(service.cost_basis_paise / 100));
  const [targetMargin, setTargetMargin] = useState(service.target_margin_percent === null ? "" : String(service.target_margin_percent));
  const [sourceNote, setSourceNote] = useState(service.source_note ?? "");

  useEffect(() => {
    setBasePrice(service.base_price_paise === null ? "" : String(service.base_price_paise / 100));
    setMinimumPrice(service.minimum_price_paise === null ? "" : String(service.minimum_price_paise / 100));
    setCostBasis(service.cost_basis_paise === null ? "" : String(service.cost_basis_paise / 100));
    setTargetMargin(service.target_margin_percent === null ? "" : String(service.target_margin_percent));
    setSourceNote(service.source_note ?? "");
  }, [service.base_price_paise, service.minimum_price_paise, service.cost_basis_paise, service.target_margin_percent, service.source_note]);

  const parsedBase = Number(basePrice);
  const parsedCost = Number(costBasis);
  const parsedMargin = Number(targetMargin);
  const canActivate = basePrice.trim() !== "" && costBasis.trim() !== "" && targetMargin.trim() !== "" &&
    sourceNote.trim().length >= 8 &&
    Number.isFinite(parsedBase) && parsedBase > 0 && Number.isFinite(parsedCost) && parsedCost >= 0 &&
    Number.isFinite(parsedMargin) && parsedMargin >= 0 && parsedMargin < 100;

  const save = (activate: boolean) => {
    if (basePrice.trim() === "" || !Number.isFinite(parsedBase) || parsedBase < 0) return;
    const minimum = minimumPrice.trim() === "" ? undefined : Number(minimumPrice);
    const cost = costBasis.trim() === "" ? undefined : parsedCost;
    const margin = targetMargin.trim() === "" ? undefined : parsedMargin;
    if (minimum !== undefined && (!Number.isFinite(minimum) || minimum < 0)) return;
    onSave({
      serviceCode: service.code,
      basePricePaise: Math.round(parsedBase * 100),
      ...(minimum === undefined ? {} : { minimumPricePaise: Math.round(minimum * 100) }),
      ...(cost === undefined ? {} : { costBasisPaise: Math.round(cost * 100) }),
      ...(margin === undefined ? {} : { targetMarginPercent: margin }),
      sourceNote,
      activate,
    });
  };

  const floorLabel = canActivate ? money(Math.ceil(parsedCost * 100 / (1 - parsedMargin / 100))) : "Enter cost + margin";
  return (
    <article className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="font-semibold">{service.name}</h4>
          <p className="mt-1 text-xs text-muted">{service.code} · {service.category} · {service.pricing_method} / {service.unit_label} · {service.classification}</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs">{service.rate_active ? `Active v${service.version ?? "?"}` : service.version ? service.active_version !== null ? `Draft v${service.version} · Active v${service.active_version}` : `Draft / inactive v${service.version}` : "No rate"}</span>
      </div>
      {service.active_version !== null ? (
        <p className="mt-2 text-xs text-muted">Currently customer-visible: version {service.active_version} · {money(history.find((entry) => entry.active)?.basePricePaise)} per {service.unit_label}. Any newer inactive version is only a draft.</p>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MoneyInput label="Customer selling price / unit (₹)" value={basePrice} onChange={setBasePrice} />
        <MoneyInput label="Minimum quote total (₹)" value={minimumPrice} onChange={setMinimumPrice} />
        <MoneyInput label="Documented delivery cost / unit (₹)" value={costBasis} onChange={setCostBasis} />
        <label className="text-xs font-semibold text-muted">Target gross margin (%)
          <input type="number" min="0" max="99.99" step="0.01" value={targetMargin} onChange={(event) => setTargetMargin(event.target.value)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Required to activate" />
        </label>
      </div>
      <label className="mt-3 block text-xs font-semibold text-muted">Cost / supplier evidence note
        <input value={sourceNote} onChange={(event) => setSourceNote(event.target.value)} maxLength={500} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Reference to vendor quote, labour estimate or cost evidence" />
      </label>
      {history.length ? (
        <details className="mt-3 rounded-xl border border-line bg-white p-3">
          <summary className="cursor-pointer text-sm font-semibold">Rate history ({history.length} versions)</summary>
          <div className="mt-3 space-y-2">
            {history.map((entry) => (
              <div key={`${entry.serviceCode}:${entry.version}`} className="grid gap-1 border-t border-line pt-2 text-xs sm:grid-cols-[1fr_auto]">
                <span className="font-semibold">v{entry.version} · {money(entry.basePricePaise)} / unit · {entry.active ? "Active" : "Inactive"}</span>
                <span className="text-muted">Cost {money(entry.costBasisPaise)} · Margin {entry.targetMarginPercent === null ? "—" : `${entry.targetMarginPercent}%`}</span>
                <span className="text-muted">Effective {new Date(entry.effectiveFrom).toLocaleDateString("en-IN")}{entry.effectiveTo ? ` → ${new Date(entry.effectiveTo).toLocaleDateString("en-IN")}` : ""}</span>
                {entry.sourceNote ? <span className="text-muted">Evidence: {entry.sourceNote}</span> : null}
              </div>
            ))}
          </div>
        </details>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">Minimum selling price for the target margin: <strong>{floorLabel}</strong> · {sourceNote.trim().length < 8 ? "Add a cost evidence/reference note to activate." : `Service availability: ${service.fulfillment_status}`}</p>
        <div className="flex gap-2">
          <button type="button" disabled={saving || !basePrice.trim() || !Number.isFinite(parsedBase) || parsedBase < 0} onClick={() => save(false)} className="min-h-10 rounded-lg border border-line px-4 text-sm font-semibold disabled:opacity-50">Save draft</button>
          <button type="button" disabled={saving || !canActivate} onClick={() => save(true)} className="min-h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50">Activate rate</button>
        </div>
      </div>
    </article>
  );
}

function ActualCostOrder({ order, services, saving, onSave }: {
  order: {
    orderId: string;
    quoteNumber: string;
    titleName: string;
    status: string;
    amountPaise: number;
    revenueBasisPaise: number;
    taxPaise: number;
    currency: string;
    createdAt: string;
    refundsPaise: number;
    refundRevenueImpactPaise: number;
    chargebacksPaise: number;
    chargebackRevenueImpactPaise: number;
    internalCostPaise: number;
    passThroughCostPaise: number;
    paymentFeePaise: number;
    actualCostPaise: number;
    grossProfitPaise: number;
    grossMarginPercent: number | null;
    costLineCount: number;
  };
  services: RateService[];
  saving: boolean;
  onSave: (data: { orderId: string; serviceCode: string | null; costType: "INTERNAL_COST" | "PASS_THROUGH" | "PAYMENT_PROCESSING"; amountPaise: number; vendorReference: string | null; evidence: Record<string, unknown>; idempotencyKey: string }) => Promise<unknown>;
}) {
  const [serviceCode, setServiceCode] = useState("");
  const [costType, setCostType] = useState<"INTERNAL_COST" | "PASS_THROUGH" | "PAYMENT_PROCESSING">("INTERNAL_COST");
  const [sourceCategory, setSourceCategory] = useState("VENDOR");
  const [amount, setAmount] = useState("");
  const [vendorReference, setVendorReference] = useState("");
  const [description, setDescription] = useState("");
  const [notice, setNotice] = useState("");

  const submit = async () => {
    const rupees = Number(amount);
    if (!amount.trim() || !Number.isFinite(rupees) || rupees <= 0) return;
    try {
      await onSave({
      orderId: order.orderId,
      serviceCode: serviceCode || null,
      costType,
      amountPaise: Math.round(rupees * 100),
      vendorReference: vendorReference.trim() || null,
      evidence: { sourceCategory, description: description.trim() },
        idempotencyKey: crypto.randomUUID(),
      });
      setNotice("Cost entry recorded in the Bridge financial ledger.");
      setAmount("");
      setVendorReference("");
      setDescription("");
    } catch {
      setNotice("The cost was not recorded. Correct the error above and retry.");
    }
  };

  return (
    <article className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <strong className="text-sm">{order.quoteNumber} · {order.titleName}</strong>
          <p className="mt-1 text-xs text-muted">Order {order.status.replaceAll("_"," ")} · Customer total {money(order.amountPaise)} · Revenue before tax {money(order.revenueBasisPaise)} · Tax {money(order.taxPaise)} · {order.costLineCount} cost entries recorded</p>
        </div>
        <div className="text-right">
          <span className="block text-sm font-semibold tabular-nums">Gross profit before tax (recorded costs): {money(order.grossProfitPaise)}</span>
          {order.grossProfitPaise < 0 ? <span className="mt-1 inline-flex rounded-full border border-red-300 px-2 py-0.5 text-[10px] font-bold text-red-700">LOSS WARNING</span> : null}
          <span className="mt-1 block text-xs text-muted">Margin {order.grossMarginPercent === null ? "—" : `${order.grossMarginPercent}%`}</span>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Metric label="Refunds (gross)" value={money(order.refundsPaise)} />
        <Metric label="Refund revenue impact" value={money(order.refundRevenueImpactPaise)} />
        <Metric label="Chargebacks (gross)" value={money(order.chargebacksPaise)} />
        <Metric label="Chargeback revenue impact" value={money(order.chargebackRevenueImpactPaise)} />
        <Metric label="Direct costs" value={money(order.internalCostPaise)} />
        <Metric label="Pass-through" value={money(order.passThroughCostPaise)} />
        <Metric label="Payment fees" value={money(order.paymentFeePaise)} />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-semibold text-muted">Service line
          <select value={serviceCode} onChange={(event) => setServiceCode(event.target.value)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="">Unallocated / order-level</option>
            {services.map((service) => <option key={service.code} value={service.code}>{service.name} ({service.code})</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Ledger cost type
          <select value={costType} onChange={(event) => setCostType(event.target.value as typeof costType)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="INTERNAL_COST">Direct cost (staff / vendor)</option>
            <option value="PASS_THROUGH">Pass-through cost</option>
            <option value="PAYMENT_PROCESSING">Payment processing fee</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Cost source
          <select value={sourceCategory} onChange={(event) => setSourceCategory(event.target.value)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg">
            <option value="VENDOR">Vendor / supplier</option>
            <option value="STAFF_LABOUR">Staff / labour</option>
            <option value="STORAGE">Storage / recovery</option>
            <option value="TRANSFER">Transfer / retrieval</option>
            <option value="PAYMENT_FEE">Payment fee</option>
            <option value="OTHER">Other direct cost</option>
          </select>
        </label>
        <MoneyInput label="Actual cost (₹)" value={amount} onChange={setAmount} />
        <label className="text-xs font-semibold text-muted">Vendor / receipt reference
          <input value={vendorReference} onChange={(event) => setVendorReference(event.target.value)} maxLength={200} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Invoice or internal reference" />
        </label>
        <label className="text-xs font-semibold text-muted">Cost evidence note
          <input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Verified supplier/labour/storage evidence" />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">{notice || "Gross profit uses only costs currently recorded against this order. Add every vendor, staff, storage, transfer and payment cost; missing cost entries are not assumed to be zero. Internal cost evidence stays private to Finance / Super Admin."}</p>
        <button type="button" disabled={saving || !amount.trim() || !Number.isFinite(Number(amount)) || Number(amount) <= 0} onClick={submit} className="min-h-10 rounded-lg border border-line px-4 text-sm font-semibold disabled:opacity-50">Record actual cost</button>
      </div>
    </article>
  );
}

function MoneyInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="text-xs font-semibold text-muted">{label}
      <input type="number" min="0" step="0.01" value={value} onChange={(event) => onChange(event.target.value)} className="mt-2 h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-fg" placeholder="Not configured" />
    </label>
  );
}

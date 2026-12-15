import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { getBridgeFinanceSummary } from "@/lib/bridge/financial-reporting";

export const Route = createFileRoute("/admin/finance")({ component: AdminFinance });

function AdminFinance() {
  const [from, setFrom] = useState(() => new Date(Date.now() - 29 * 86400000).toISOString().slice(0,10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0,10));
  return <RequireBridge allow="internal">{actor =>
    <BridgeShell actor={actor} title="Bridge Finance">
      <FinanceView from={from} to={to} setFrom={setFrom} setTo={setTo}/>
    </BridgeShell>
  }</RequireBridge>;
}

function FinanceView({from,to,setFrom,setTo}:{
  from:string;to:string;setFrom:(v:string)=>void;setTo:(v:string)=>void;
}) {
  const query = useQuery({
    queryKey:["bridge-finance-summary",from,to],
    queryFn:()=>getBridgeFinanceSummary({data:{from,to}}),
    retry:false,
  });
  const r=query.data;
  const cards=[
    ["Collected revenue",r?.collectedRevenuePaise],
    ["Refunds",r?.refundsPaise],
    ["Chargebacks",r?.chargebacksPaise],
    ["Payment fees",r?.paymentFeesPaise],
    ["Tax recorded",r?.taxPaise],
    ["Operating costs",r?.operatingCostsPaise],
    ["Pass-through costs",r?.passThroughCostsPaise],
    ["Settlement liabilities",r?.settlementsPaise],
  ] as const;
  const invalidPeriod = from > to;
  return <div className="space-y-6">
    <header className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finance · Bridge ledger only</p>
      <h1 className="font-display text-3xl font-semibold">Collected revenue and costs</h1>
      <p className="text-sm text-muted">This report reads recorded Bridge ledger entries. It does not infer revenue from quotes, invoices or unsigned deals, and it does not report Loop collections.</p>
    </header>
    <section className="flex flex-wrap gap-3">
      <label className="text-xs text-muted">From <input type="date" value={from} onChange={e=>setFrom(e.target.value)} className="ml-2 rounded border border-line bg-surface p-2 text-fg"/></label>
      <label className="text-xs text-muted">To <input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)} className="ml-2 rounded border border-line bg-surface p-2 text-fg"/></label>
    </section>
    {invalidPeriod ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Choose a valid date range. The start date must not be after the end date.</p> : null}
    {!invalidPeriod && query.isLoading ? <p className="text-sm text-muted">Loading ledger summary…</p> : null}
    {!invalidPeriod && query.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Finance summary unavailable. No financial totals are assumed.</p> : null}
    {!invalidPeriod && r ? <>
      {r.rows.length === 0 ? <p role="status" className="rounded-xl border border-line p-4 text-sm">No posted Bridge ledger entries for this period. Displayed zero values are ledger totals only—not proof that the business had no revenue or costs. Reconcile provider records and unposted bills before using this as a profit report.</p> : null}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([label,value])=><div key={label} className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-xl font-semibold tabular-nums">{money(value ?? 0)}</p></div>)}
      </section>
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-sm"><thead><tr className="border-b border-line text-xs text-muted"><th className="p-3">Entry</th><th className="p-3">Classification</th><th className="p-3">Records</th><th className="p-3 text-right">Amount</th></tr></thead><tbody>
          {r.rows.map((row,i)=><tr key={i} className="border-b border-line last:border-0"><td className="p-3">{row.entryType}</td><td className="p-3">{row.classification}</td><td className="p-3 tabular-nums">{row.entryCount}</td><td className="p-3 text-right tabular-nums">{money(row.amountPaise)}</td></tr>)}
        </tbody></table>
      </div>
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Reconciliation evidence</h2>
          <p className="text-sm text-muted">Record counts from the connected Bridge database. These are evidence checks, not verified provider settlements or complete company accounts.</p>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-line text-xs text-muted"><th className="p-3">Source</th><th className="p-3">Records</th><th className="p-3 text-right">Recorded amount</th><th className="p-3">Evidence status</th></tr></thead>
            <tbody>
              {Object.entries(r.evidence).map(([source,item])=><tr key={source} className="border-b border-line last:border-0">
                <td className="p-3">{source.replaceAll("_"," ")}</td>
                <td className="p-3 tabular-nums">{item.records}</td>
                <td className="p-3 text-right tabular-nums">{item.amountPaise ? money(item.amountPaise) : "—"}</td>
                <td className="p-3">{source === "bridge_service_rates" ? (item.records ? "Rate rows present; activation not implied" : "No active rate rows") : item.records ? "Records present; reconciliation required" : "No records in selected period"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">Razorpay provider settlement statements, OCI/Vercel/Supabase/Hostinger invoices, and Loop-to-Bridge internal consumption evidence are not imported by this ledger query. Missing evidence remains unreconciled.</p>
      </section>
      <p className="text-xs text-muted">{r.note}</p>
    </>:null}
  </div>;
}
function money(paise:number) {
  return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(paise/100);
}

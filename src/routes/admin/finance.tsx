import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { getFinanceConsoleData, type FinanceConsoleData } from "@/lib/bridge/finance-console";

type FinanceTab = "overview" | "razorpay" | "invoices" | "revenue" | "settlements" | "reports" | "reconciliation";
const tabs: Array<{ id: FinanceTab; label: string }> = [
  { id: "overview", label: "Overview" }, { id: "razorpay", label: "Razorpay" },
  { id: "invoices", label: "Invoices" }, { id: "revenue", label: "Revenue" },
  { id: "settlements", label: "Settlements" }, { id: "reports", label: "Reports" },
  { id: "reconciliation", label: "Reconciliation" },
];
const money = (paise: number | null | undefined) => paise == null ? "Not verified" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(paise / 100);
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

export const Route = createFileRoute("/admin/finance")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: FinanceTab } => ({
    tab: tabs.some((item) => item.id === search.tab) ? search.tab as FinanceTab : undefined,
  }),
  component: Page,
});

function Page() {
  const search = Route.useSearch() as { tab?: FinanceTab };
  const tab = search.tab ?? "overview";
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Finance">
      <DeskHeader desk="Finance" purpose="Company revenue, Razorpay transactions, invoices, settlements and reconciliation." whoNext="super_admin" />
      <FinanceBody tab={tab} />
    </BridgeShell>
  )}</RequireBridge>;
}

function FinanceBody({ tab }: { tab: FinanceTab }) {
  const query = useQuery({ queryKey: ["super-admin-finance"], queryFn: () => getFinanceConsoleData(), staleTime: 30_000, retry: 1 });
  const data = query.data;
  const download = (name: string, csv: string) => {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  };
  const csv = useMemo(() => {
    if (!data?.payments) return "";
    const rows = [["payment_id","purpose","provider","order_id","provider_payment_id","amount_paise","currency","status","fee_paise","tax_paise","refund_paise","chargeback_paise","created_at"],
      ...data.payments.map((p) => [p.id,p.purpose,p.provider,p.provider_order_id ?? "",p.provider_payment_id ?? "",p.amount_paise,p.currency,p.status,p.provider_fee_paise ?? "",p.provider_tax_paise ?? "",p.refunded_amount_paise,p.chargeback_amount_paise,p.created_at])];
    return rows.map((r) => r.map((v) => { const s=String(v); return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s; }).join(",")).join("\r\n") + "\r\n";
  }, [data]);
  return <div className="space-y-5">
    <nav aria-label="Finance sections" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
      {tabs.map((item) => <Link key={item.id} to="/admin/finance" search={{ tab: item.id }} aria-current={tab===item.id ? "page" : undefined} className={`flex min-h-11 items-center justify-center rounded-full border px-3 text-xs font-semibold sm:px-4 sm:text-sm ${tab===item.id ? "border-accent bg-accent text-white" : "border-line bg-surface text-muted hover:border-accent"}`}>{item.label}</Link>)}
    </nav>
    {query.isPending ? <p className="rounded-2xl border border-line bg-surface p-6 text-sm text-muted">Loading verified Finance records…</p> : null}
    {query.isError ? <section className="rounded-2xl border border-line bg-surface p-6"><h2 className="font-semibold">Finance data unavailable</h2><p className="mt-2 text-sm text-muted">The read-only Finance query failed. No financial figures are shown.</p><button className="mt-4 rounded-full bg-fg px-4 py-2 text-sm text-bg" onClick={() => void query.refetch()}>Retry</button></section> : null}
    {data ? <FinancePanel tab={tab} data={data} onDownload={() => download("bridge-finance-payments.csv", csv)} /> : null}
    {data?.unavailable.length ? <p className="text-xs text-muted">Some data sources are unavailable: {data.unavailable.join(", ")}. Their figures are intentionally withheld.</p> : null}
    <p className="text-xs leading-5 text-muted">Read-only workspace. Gross collections are not bank settlements. Loop Production revenue is not included until its signed data feed is verified. No payment, refund, invoice or settlement action is available from this page.</p>
  </div>;
}

function FinancePanel({ tab, data, onDownload }: { tab: FinanceTab; data: FinanceConsoleData; onDownload: () => void }) {
  const s = data.summary;
  const payments = data.payments ?? [];
  const invoices = data.invoices ?? [];
  const webhooks = data.webhooks ?? [];
  const allocations = data.settlementLines ?? [];
  const captured = payments.filter((p) => p.status === "captured");
  const failed = payments.filter((p) => p.status === "failed");
  const refunded = payments.filter((p) => p.status === "refunded" || p.refunded_amount_paise > 0);
  const gross = captured.reduce((n,p) => n + p.amount_paise, 0);
  const fees = captured.every((p) => p.provider_fee_paise != null) ? captured.reduce((n,p) => n + (p.provider_fee_paise ?? 0),0) : null;
  const tax = captured.every((p) => p.provider_tax_paise != null) ? captured.reduce((n,p) => n + (p.provider_tax_paise ?? 0),0) : null;
  if (tab === "overview") return <div className="space-y-4">
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi label="Bridge service revenue ledger" value={money(s.revenuePaise)} detail="Ledger total; not all company revenue" />
      <Kpi label="Refunds recorded" value={money(s.refundsPaise)} detail="Bridge service ledger" />
      <Kpi label="Gateway fees" value={money(s.paymentFeesPaise)} detail="Recorded fees only" />
      <Kpi label="Net profit" value={money(s.netProfitAfterBridgeSharePaise)} detail="Service ledger calculation only" />
    </section>
    <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Razorpay snapshot · Bridge records</h2><div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4"><Kpi label="Captured" value={money(gross)} detail={String(captured.length)+" payments"} /><Kpi label="Failed" value={String(failed.length)} detail="Local payment records" /><Kpi label="Refunded" value={String(refunded.length)} detail="Includes partial refunds" /><Kpi label="Fee coverage" value={fees===null ? "Incomplete" : money(fees)} detail={tax===null ? "Tax not fully verified" : "Tax "+money(tax)} /></div></section>
  </div>;
  if (tab === "razorpay") return <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Razorpay transactions</h2><p className="mt-1 text-xs text-muted">Latest {payments.length} local Bridge payment records. Status comes from the application ledger.</p><Rows headers={["Payment / purpose","Provider reference","Status","Amount","Fee / refund"]} rows={payments.map(p=>[<><strong>{p.id}</strong><span className="block text-xs text-muted">{p.purpose} · {p.provider}</span></>,<>{p.provider_payment_id ?? "Payment ID pending"}<span className="block text-xs text-muted">{p.provider_order_id ?? "Order ID pending"}</span></>,p.status,money(p.amount_paise),<>{money(p.provider_fee_paise)} / {money(p.refunded_amount_paise)}</>])} /></section>;
  if (tab === "invoices") return <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Service invoices</h2><p className="mt-1 text-xs text-muted">Existing invoice records only. Customer GST details, invoice PDF generation and credit notes are not yet wired.</p><Rows headers={["Invoice","Status","Subtotal","Tax","Total","Issued"]} rows={invoices.map(i=>[i.invoice_number,i.status,money(i.subtotal_paise),money(i.tax_paise),money(i.total_paise),date(i.issued_at)])} empty="No invoice records returned." /></section>;
  if (tab === "revenue") return <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Revenue ledger</h2><p className="mt-1 text-xs text-muted">Bridge commercial service ledger, not consolidated company or Loop revenue.</p><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Kpi label="Revenue" value={money(s.revenuePaise)} detail="REVENUE entries" /><Kpi label="Tax" value={money(s.taxPaise)} detail="TAX entries" /><Kpi label="Operating costs" value={money(s.operatingCostsPaise)} detail="INTERNAL_COST entries" /><Kpi label="Pass-through" value={money(s.passThroughCostsPaise)} detail="PASS_THROUGH entries" /><Kpi label="Chargebacks" value={money(s.chargebacksPaise-s.chargebackReversalsPaise)} detail="Net open chargebacks" /><Kpi label="Contractual settlements" value={money(s.contractualSettlementsPaise)} detail="Recorded allocation basis" /></div></section>;
  if (tab === "settlements") return <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Settlement allocations</h2><p className="mt-1 text-xs text-muted">Contractual allocations are not Razorpay bank payouts. Bank settlement ID and UTR are not connected.</p><Rows headers={["Title","Beneficiary","Basis","Amount","Status","Created"]} rows={allocations.map(a=>[a.title_name ?? "Title unavailable",a.beneficiary_type,a.basis,money(a.amount_paise),a.status,date(a.created_at)])} empty="No allocation rows returned." /></section>;
  if (tab === "reports") return <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Finance reports</h2><p className="mt-1 text-sm text-muted">Download payment ledger records for offline accounting review. This export does not certify settlements or tax filings.</p><button disabled={!data.payments?.length} onClick={onDownload} className="mt-4 min-h-11 rounded-full bg-fg px-5 text-sm font-semibold text-bg disabled:opacity-40">Download payments CSV ({payments.length})</button></section>;
  return <section className="rounded-2xl border border-line bg-surface p-5"><h2 className="font-semibold">Payment reconciliation</h2><p className="mt-1 text-xs text-muted">Local payment, webhook and entitlement evidence. No automated repair or duplicate creation is performed.</p><div className="mt-3 grid gap-3 sm:grid-cols-3"><Kpi label="Webhook events" value={String(webhooks.length)} detail="Latest 100 events" /><Kpi label="Processed" value={String(webhooks.filter(w=>w.status==="processed").length)} detail="Webhook ledger" /><Kpi label="Failed / pending" value={String(webhooks.filter(w=>w.status!=="processed").length)} detail="Requires investigation" /></div><Rows headers={["Event","Event ID","Status","Received","Processed"]} rows={webhooks.map(w=>[w.event_name,w.event_id,w.status,date(w.created_at),date(w.processed_at)])} empty="No webhook events returned." /></section>;
}

function Kpi({label,value,detail}:{label:string;value:string;detail:string}) { return <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted">{detail}</p></article>; }
function Rows({headers,rows,empty}:{headers:string[];rows:ReactNode[][];empty?:string}) { return <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead><tr className="border-b border-line text-xs text-muted">{headers.map(h=><th key={h} className="px-3 py-3 font-semibold">{h}</th>)}</tr></thead><tbody>{rows.length ? rows.map((r,i)=><tr key={i} className="border-b border-line last:border-0">{r.map((cell,j)=><td key={j} className="px-3 py-3 align-top">{cell}</td>)}</tr>) : <tr><td colSpan={headers.length} className="px-3 py-8 text-center text-sm text-muted">{empty ?? "No records found."}</td></tr>}</tbody></table></div>; }

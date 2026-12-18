import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import type { BridgeActor } from "@/lib/bridge/session";
import { getSalesCentreSnapshot } from "@/lib/bridge/sales-centre";
import { listBusinessEnquiries, listServiceReadiness } from "@/lib/bridge/business-enquiries";

export const Route = createFileRoute("/sales")({ component: SalesCentre });

const number = (value: unknown) => new Intl.NumberFormat("en-IN").format(Number(value ?? 0));
const money = (paise: unknown) => { const value = BigInt(String(paise ?? 0)); const rupees = value / 100n; const subunits = String(value % 100n).padStart(2, "0"); return `₹${new Intl.NumberFormat("en-IN").format(rupees)}.${subunits}`; };

function SalesCentre() {
  return <RequireBridge allow="internal">{(actor) => <BridgeShell actor={actor} title="Sales Centre"><SalesBody actor={actor} /></BridgeShell>}</RequireBridge>;
}

function SalesBody({ actor }: { actor: BridgeActor }) {
  const snapshot = useQuery({ queryKey: ["bridge-sales-centre-snapshot"], queryFn: () => getSalesCentreSnapshot(), retry: 1 });
  const enquiries = useQuery({ queryKey: ["bridge-business-enquiries"], queryFn: () => listBusinessEnquiries(), retry: 1 });
  const services = useQuery({ queryKey: ["bridge-sales-service-readiness"], queryFn: () => listServiceReadiness(), retry: 1 });

  if (snapshot.isPending) return <p className="text-sm text-muted">Loading Sales Centre…</p>;
  if (snapshot.isError || !snapshot.data) return <p role="alert" className="rounded-xl border border-line p-5 text-sm">Sales Centre data is unavailable. Verify the Sales role, database binding and migrations.</p>;

  const data = snapshot.data as any;
  const enquiryRows = (enquiries.data as any)?.enquiries ?? [];
  const serviceRows = (services.data as any[]) ?? [];
  const orderCount = (data.ordersByStatus ?? []).reduce((sum: number, row: any) => sum + Number(row.count ?? 0), 0);
  const paymentEventCount = (data.paymentEventsByStatus ?? []).reduce((sum: number, row: any) => sum + Number(row.count ?? 0), 0);
  const dealCount = (data.dealsByStatus ?? []).reduce((sum: number, row: any) => sum + Number(row.count ?? 0), 0);
  const serviceOrderCount = (data.serviceOrdersByStatus ?? []).reduce((sum: number, row: any) => sum + Number(row.count ?? 0), 0);
  const ledgerCount = (data.ledgerByType ?? []).reduce((sum: number, row: any) => sum + Number(row.count ?? 0), 0);

  return <div className="space-y-6">
    <header className="rounded-2xl border border-line bg-surface p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-accent">Commercial operations</p>
      <h2 className="mt-2 font-display text-2xl font-semibold">Bridge + Loop Sales Centre</h2>
      <p className="mt-2 max-w-3xl text-sm text-muted">Track enquiries, services, buyer deals and Loop TVOD activity from one workspace. Sales can manage commercial follow-up, but cannot approve rights, QC, licensing, publication or playback.</p>
      <a href="https://crayonsloop.in/browse" target="_blank" rel="noreferrer" className="mt-4 inline-flex rounded-full border border-line px-4 py-2 text-sm font-semibold text-accent">Open Crayons Loop catalogue ↗</a>
    </header>

    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="font-semibold">Loop TVOD revenue reconciliation</h3><p className="mt-1 text-xs text-muted">Compares bound Loop orders with Bridge capture/refund ledger records.</p></div>
        <span className={data.loopTvodReconciliation?.status === "PASS" ? "rounded-full border border-emerald-600 px-3 py-1 text-xs font-semibold text-emerald-700" : "rounded-full border border-amber-600 px-3 py-1 text-xs font-semibold text-amber-700"}>{data.loopTvodReconciliation?.status ?? "NOT VERIFIED"}</span>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Bound TVOD orders" value={number(data.loopTvodReconciliation?.boundOrders)} detail="Captured or refunded" />
        <Metric label="Loop captured amount" value={money(data.loopTvodReconciliation?.orderCapturePaise)} detail="Registered order source" />
        <Metric label="Bridge capture ledger" value={money(data.loopTvodReconciliation?.ledgerCapturePaise)} detail={number(data.loopTvodReconciliation?.ledgerCaptureCount) + " entries"} />
        <Metric label="Bridge refund ledger" value={money(data.loopTvodReconciliation?.ledgerRefundPaise)} detail={number(data.loopTvodReconciliation?.ledgerRefundCount) + " entries"} />
      </div>
      {(data.loopTvodReconciliation?.reasons ?? []).length > 0 ? <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted">{data.loopTvodReconciliation.reasons.map((reason: string) => <li key={reason}>{reason}</li>)}</ul> : <p className="mt-4 text-sm text-muted">Capture totals and processed refunds match the Bridge ledger, with no pending or stale orders.</p>}
    </section>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      <Metric label="Business enquiries" value={enquiries.isError ? "Unavailable" : number(enquiryRows.length)} detail="Lead queue" />
      <Metric label="Loop TVOD orders" value={number(orderCount)} detail="Source order records" />
      <Metric label="Loop payment events" value={number(paymentEventCount)} detail="Webhook event records" />
      <Metric label="Bridge deals" value={number(dealCount)} detail="Commercial pipeline" />
      <Metric label="Service orders" value={number(serviceOrderCount)} detail="Bridge services" />
      <Metric label="Ledger entries" value={number(ledgerCount)} detail="Recorded source entries" />
    </section>

    <section className="grid gap-4 xl:grid-cols-2">
      <div className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-semibold">Loop TVOD order status</h3>
        <p className="mt-1 text-xs text-muted">Amounts are source order amounts, not certified net revenue.</p>
        <div className="mt-4 space-y-3">
          {(data.ordersByStatus ?? []).length ? data.ordersByStatus.map((row: any) => <div key={row.status} className="flex items-center justify-between gap-3 border-b border-line pb-2 text-sm"><span>{row.status}</span><span className="text-right tabular-nums">{number(row.count)} · {money(row.amount_paise)}</span></div>) : <p className="text-sm text-muted">No Loop TVOD order records.</p>}
        </div>
        <h3 className="mt-6 font-semibold">Payment event status</h3>
        <div className="mt-3 space-y-2">
          {(data.paymentEventsByStatus ?? []).length ? data.paymentEventsByStatus.map((row: any) => <div key={row.status} className="flex justify-between text-sm"><span>{row.status}</span><span className="tabular-nums">{number(row.count)}</span></div>) : <p className="text-sm text-muted">No payment events recorded.</p>}
        </div>
      </div>

      <div className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-semibold">Bridge commercial pipeline</h3>
        <div className="mt-4 space-y-3">
          {(data.dealsByStatus ?? []).length ? data.dealsByStatus.map((row: any) => <div key={row.status} className="flex justify-between border-b border-line pb-2 text-sm"><span>{row.status}</span><span className="tabular-nums">{number(row.count)}</span></div>) : <p className="text-sm text-muted">No Bridge deals recorded.</p>}
        </div>
        <h3 className="mt-6 font-semibold">Financial ledger source entries</h3>
        <p className="mt-1 text-xs text-muted">A ledger entry count is not a payment reconciliation certificate.</p>
        <div className="mt-3 space-y-2">
          {(data.ledgerByType ?? []).length ? data.ledgerByType.map((row: any) => <div key={row.entry_type} className="flex justify-between text-sm"><span>{row.entry_type}</span><span className="tabular-nums">{number(row.count)} · {money(row.amount_paise)}</span></div>) : <p className="text-sm text-muted">No financial ledger entries recorded.</p>}
        </div>
      </div>
    </section>

    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Recent Bridge deals</h3><span className="text-xs text-muted">Latest 20 · read-only</span></div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[600px] text-left text-sm">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="pb-2 pr-3">Title</th><th className="pb-2 pr-3">Buyer</th><th className="pb-2 pr-3">Status</th><th className="pb-2 pr-3">Fee</th><th className="pb-2">Created</th></tr></thead>
          <tbody>{(data.recentDeals ?? []).length ? data.recentDeals.map((row: any) => <tr key={row.id} className="border-b border-line"><td className="py-3 pr-3">{row.title_name ?? "Unlinked title"}</td><td className="py-3 pr-3">{row.buyer_name ?? "Unresolved buyer"}</td><td className="py-3 pr-3">{row.status}</td><td className="py-3 pr-3">{row.currency} {row.license_fee ?? "—"}</td><td className="py-3">{row.created_at ? new Date(row.created_at).toLocaleString("en-IN") : "—"}</td></tr>) : <tr><td colSpan={5} className="py-5 text-center text-muted">No Bridge deals yet.</td></tr>}</tbody>
        </table>
      </div>
    </section>

    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Recent Loop orders</h3><span className="text-xs text-muted">Latest 20 · read-only</span></div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="pb-2 pr-3">Title</th><th className="pb-2 pr-3">Order</th><th className="pb-2 pr-3">Status</th><th className="pb-2 pr-3">Amount</th><th className="pb-2">Created</th></tr></thead>
          <tbody>{(data.recentLoopOrders ?? []).length ? data.recentLoopOrders.map((row: any) => <tr key={row.id} className="border-b border-line"><td className="py-3 pr-3">{row.loop_title ?? "Unresolved title"}</td><td className="py-3 pr-3 font-mono text-xs">{row.razorpay_order_id ?? "—"}</td><td className="py-3 pr-3">{row.status}</td><td className="py-3 pr-3">{money(row.amount_paise)}</td><td className="py-3">{row.created_at ? new Date(row.created_at).toLocaleString("en-IN") : "—"}</td></tr>) : <tr><td colSpan={5} className="py-5 text-center text-muted">No TVOD orders yet.</td></tr>}</tbody>
        </table>
      </div>
    </section>

    <section className="grid gap-4 xl:grid-cols-2">
      <div className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-semibold">Service catalogue</h3>
        <p className="mt-1 text-xs text-muted">Availability is displayed as configured; Sales cannot change fulfilment settings.</p>
        <div className="mt-4 space-y-3">{services.isError ? <p className="text-sm text-muted">Service catalogue unavailable.</p> : serviceRows.length ? serviceRows.map((row: any) => <div key={row.code} className="flex justify-between gap-3 border-b border-line pb-2 text-sm"><span>{row.name}</span><span className="text-right text-muted">{row.fulfillment_status ?? "UNVERIFIED"}</span></div>) : <p className="text-sm text-muted">No customer-visible services.</p>}</div>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-semibold">Lead queue</h3>
        <p className="mt-1 text-xs text-muted">Sales can review, assign Sales colleagues and update enquiry follow-up.</p>
        {enquiries.isError ? <p className="mt-4 text-sm text-muted">Enquiries unavailable for this session.</p> : <p className="mt-4 text-sm">{number(enquiryRows.filter((row: any) => row.status === "NEW").length)} new · {number(enquiryRows.filter((row: any) => row.status === "IN_REVIEW").length)} in review · {number(enquiryRows.filter((row: any) => row.status === "QUALIFIED").length)} qualified</p>}
        <a href="/admin/enquiries" className="mt-4 inline-flex rounded-full border border-line px-4 py-2 text-sm font-semibold">Open enquiry desk</a>
      </div>
    </section>

    <p className="text-xs text-muted">Current operator: {actor.internalRole?.replaceAll("_", " ")} · Snapshot: {data.generatedAt ? new Date(data.generatedAt).toLocaleString("en-IN") : "unknown"} · Read-only reporting. Bridge authorization remains separate from Loop delivery.</p>
  </div>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted">{detail}</p></div>;
}

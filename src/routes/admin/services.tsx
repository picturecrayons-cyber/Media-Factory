import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { ServiceRequestQueue } from "@/components/bridge/service-centre";
import { getCommercialFinancialSummary } from "@/lib/bridge/service-revenue";

export const Route = createFileRoute("/admin/services")({ component: ServicesWorkspace });

function ServicesWorkspace() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Services & Operations">
          <div className="mx-auto max-w-6xl space-y-5">
            <header>
              <p className="text-xs font-semibold uppercase tracking-wider text-accent">Business operations</p>
              <h2 className="mt-1 font-display text-3xl font-semibold">Services & Operations</h2>
              <p className="mt-2 text-sm text-muted">Review Creator and Studio service requests here. Quotes, verified payment, provider assignment and delivery are tracked separately from title review and licensing.</p>
            </header>
            <FinancialSummary />
            <ServiceRequestQueue />
            <section className="grid gap-3 sm:grid-cols-2">
              <WorkspaceLink to="/internal" title="Distribution & Operations" detail="Existing Loop destination, delivery and operator workflows." />
              <WorkspaceLink to="/admin/workstations" title="Production Control" detail="Existing QC, rights, assets, buyer gates and delivery workstation." />
              <WorkspaceLink to="/admin" title="Commercial & Finance" detail="Existing administrative overview and finance services." />
              <WorkspaceLink to="/admin-cms" title="Website CMS" detail="Bridge website content controls." />
            </section>
            <p className="rounded-sm border border-line p-4 text-xs text-muted">No service, QC, legal, title, payment, entitlement or publication action is executed by this entry page. Existing server-side permissions and release gates remain in force.</p>
            <Link to="/dashboard" className="inline-block border-t border-line pt-4 text-sm text-accent hover:underline">Founder Centre →</Link>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function WorkspaceLink({ to, title, detail }: { to: string; title: string; detail: string }) {
  return (
    <Link to={to as any} className="rounded-sm border border-line p-4 hover:border-accent">
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted">{detail}</p>
      <p className="mt-3 text-xs font-semibold text-accent">Open existing workspace →</p>
    </Link>
  );
}

function FinancialSummary() {
  const query = useQuery({
    queryKey: ["bridge-commercial-financial-summary"],
    queryFn: () => getCommercialFinancialSummary(),
    retry: false,
  });
  const data = query.data;
  const metrics = data ? [
    ["Revenue", data.revenuePaise],
    ["Refunds", data.refundsPaise],
    ["Tax", data.taxPaise],
    ["Payment fees", data.paymentFeesPaise],
    ["Operating costs", data.operatingCostsPaise],
    ["Pass-through costs", data.passThroughCostsPaise],
    ["Bridge share", data.bridgeSharePaise],
    ["Net profit after Bridge share", data.netProfitAfterBridgeSharePaise],
  ] as const : [];
  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold">Commercial & service finance</h3>
          <p className="mt-1 text-sm text-muted">Read-only totals from the existing financial ledger. No payments, refunds, settlements or cost entries are created here.</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs">INR · Read only</span>
      </div>
      {query.isPending ? <p className="mt-4 text-sm text-muted">Loading financial summary…</p> : null}
      {query.isError ? <p role="alert" className="mt-4 text-sm text-muted">Financial summary unavailable: {query.error.message}</p> : null}
      {data ? <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map(([label,value]) => (
          <div key={label} className="rounded-xl border border-line bg-elevated p-3">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">₹{(Number(value)/100).toLocaleString("en-IN")}</p>
          </div>
        ))}
      </div> : null}
    </section>
  );
}

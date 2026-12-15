import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { BRIDGE_PRICING_CATALOG } from "@/lib/bridge/pricing-catalog";

export const Route = createFileRoute("/admin/pricing")({ component: AdminPricing });

function AdminPricing() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Pricing Catalogue">
          <div className="space-y-6">
            <header className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finance · Read-only</p>
              <h1 className="font-display text-3xl font-semibold">Bridge pricing catalogue</h1>
              <p className="max-w-3xl text-sm text-muted">
                Commercial planning references only. No offer on this page can create an order, invoice, subscription or entitlement.
                Proposed prices remain inactive until Finance approval and a separate release decision.
              </p>
              <div className="flex flex-wrap gap-3 text-sm">
                <a className="text-accent underline" href="/admin/workstations">Submissions &amp; Reviews</a>
                <a className="text-accent underline" href="/admin/finance">Finance Reporting</a>
                <a className="text-accent underline" href="/admin">Super Admin home</a>
              </div>
            </header>

            <section className="grid gap-3 sm:grid-cols-3">
              <Metric label="Catalogue items" value={String(BRIDGE_PRICING_CATALOG.length)} />
              <Metric label="Proposed inactive" value={String(BRIDGE_PRICING_CATALOG.filter((item) => item.status === "proposed_inactive").length)} />
              <Metric label="Checkout enabled here" value="0" />
            </section>

            <div className="overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(100px,0.7fr)_minmax(110px,0.7fr)] gap-3 border-b border-line px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted sm:grid-cols-[minmax(0,1.5fr)_120px_150px_150px]">
                <span>Product / service</span><span>Status</span><span>Reference price</span><span className="hidden sm:block">Billing</span>
              </div>
              {BRIDGE_PRICING_CATALOG.map((item) => (
                <div key={item.code} className="grid grid-cols-[minmax(0,1.5fr)_minmax(100px,0.7fr)_minmax(110px,0.7fr)] gap-3 border-b border-line px-4 py-4 last:border-0 sm:grid-cols-[minmax(0,1.5fr)_120px_150px_150px]">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{item.name}</p>
                    <p className="mt-1 text-xs text-muted">{item.code}</p>
                    <p className="mt-2 text-xs text-muted">{item.notes}</p>
                    <p className="mt-1 text-[11px] text-muted">Tax: {item.taxTreatment.replaceAll("_", " ")}</p>
                  </div>
                  <div><Status status={item.status} /></div>
                  <p className="text-sm tabular-nums">{formatPrice(item.amountPaise, item.taxTreatment)}</p>
                  <p className="hidden text-sm capitalize text-muted sm:block">{item.billing.replaceAll("_", " ")}</p>
                </div>
              ))}
            </div>

            <section className="rounded-2xl border border-line bg-surface p-5">
              <h2 className="text-sm font-semibold">Related Finance reports</h2>
              <p className="mt-2 text-sm text-muted">The Finance report reads existing Bridge financial-ledger entries only. It does not create offers, invoices or payouts.</p>
              <a className="mt-2 inline-block text-sm text-accent underline" href="/admin/finance">Open Bridge Finance report</a>
            </section>
            <section className="rounded-2xl border border-line bg-surface p-5">
              <h2 className="text-sm font-semibold">Activation controls</h2>
              <p className="mt-2 text-sm text-muted">
                This page is intentionally read-only. Existing Finance server controls can configure versioned service rates,
                tax rates and settlement rules, but activation requires separate Finance authorization and verified release gates.
                No default rights-holder split is applied.
              </p>
              <p className="mt-2 text-xs font-medium text-accent">All catalogue entries: checkout disabled · No Production changes</p>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function formatPrice(amountPaise: number | null, taxTreatment: string) {
  if (amountPaise === null) return "Custom quote";
  if (amountPaise === 0) return "Free";
  const value = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amountPaise / 100);
  return taxTreatment === "plus_applicable_gst" ? value + " + GST" : value;
}

function Status({ status }: { status: string }) {
  const label = status.replaceAll("_", " ");
  const style = status === "approved_reference"
    ? "border-sky-500/30 bg-sky-500/10 text-sky-700"
    : status === "proposed_inactive"
      ? "border-amber-500/30 bg-amber-500/10 text-amber-700"
      : "border-line bg-surface text-muted";
  return <span className={"inline-flex rounded-full border px-2 py-1 text-[10px] font-semibold uppercase " + style}>{label}</span>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p></div>;
}

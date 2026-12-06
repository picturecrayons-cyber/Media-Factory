import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listBridgeBuyerWorkspace } from "@/lib/bridge/user-management";

export const Route = createFileRoute("/admin/buyers")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Buyers,
});

function Buyers() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Buyer Management"><BuyersBody /></BridgeShell>}
    </RequireBridge>
  );
}

function asDate(value: string | Date): Date { return value instanceof Date ? value : new Date(value); }

function BuyersBody() {
  const [query, setQuery] = useState("");
  const buyersQ = useQuery({
    queryKey: ["bridge-super-admin-buyer-workspace", query],
    queryFn: () => listBridgeBuyerWorkspace({ data: { query } }),
    retry: false,
  });
  const buyers = buyersQ.data?.buyers ?? [];
  const totals = buyers.reduce((acc, buyer) => ({
    access: acc.access + buyer.activeTitleAccessCount,
    entitlements: acc.entitlements + buyer.activeEntitlementCount,
    paid: acc.paid + buyer.paidPaymentCount,
    payments: acc.payments + buyer.paymentCount,
  }), { access: 0, entitlements: 0, paid: 0, payments: 0 });

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Buyer accounts, access and commercial records</h2>
        <p className="mt-1 text-sm text-muted">Read-only inventory from Bridge buyer profiles, interests, title access, licensing packages, entitlements and payments. No payment or entitlement action is performed here.</p>
        <label className="mt-4 block text-xs font-semibold text-muted">
          Search buyer or organisation
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, email or organisation…" className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg" />
        </label>
      </section>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Buyer profiles" value={buyersQ.isPending ? "…" : String(buyers.length)} />
        <Metric label="Active title access" value={buyersQ.isPending ? "…" : String(totals.access)} />
        <Metric label="Active entitlements" value={buyersQ.isPending ? "…" : String(totals.entitlements)} />
        <Metric label="Recorded payments" value={buyersQ.isPending ? "…" : String(totals.payments)} />
      </section>
      {buyersQ.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Buyer inventory unavailable: {buyersQ.error.message}</p> : null}
      {!buyersQ.isPending && !buyersQ.isError && buyers.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No buyer profiles match this search.</p> : null}
      <div className="space-y-3">
        {buyers.map((buyer) => (
          <article key={buyer.userId} className="rounded-2xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{buyer.displayName || "Unnamed buyer"}</h3>
                <p className="mt-1 break-all text-sm text-muted">{buyer.email}</p>
                <p className="text-xs text-muted">{buyer.organizationName || "No organisation linked"}{buyer.organizationType ? ` · ${buyer.organizationType}` : ""}</p>
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs">{buyer.emailVerified ? "Email verified" : "Email not verified"}</span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-4">
              <Metric label="Interests" value={String(buyer.interestCount)} />
              <Metric label="Active title access" value={String(buyer.activeTitleAccessCount)} />
              <Metric label="Licensing packages" value={String(buyer.licensePackageCount)} />
              <Metric label="Active entitlements" value={String(buyer.activeEntitlementCount)} />
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">Title access & packages</summary>
                <div className="mt-3 space-y-3 text-xs">
                  <div>
                    <p className="font-semibold">Title access ({buyer.titleAccess.length})</p>
                    {buyer.titleAccess.length === 0 ? <p className="mt-1 text-muted">No title access grants.</p> : buyer.titleAccess.map((item) => (
                      <p key={item.titleId} className="mt-1">{item.titleName} · {item.revokedAt ? "Revoked" : item.expiresAt && asDate(item.expiresAt).getTime() < Date.now() ? "Expired" : "Active"}</p>
                    ))}
                  </div>
                  <div>
                    <p className="font-semibold">Licensing packages ({buyer.packages.length})</p>
                    {buyer.packages.length === 0 ? <p className="mt-1 text-muted">No licensing packages.</p> : buyer.packages.map((item) => (
                      <p key={item.id} className="mt-1">{item.titleName} · {item.status} · {item.deliveryStatus} · ₹{(item.pricePaise / 100).toLocaleString("en-IN")}</p>
                    ))}
                  </div>
                </div>
              </details>
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">Payment history ({buyer.paymentCount})</summary>
                <div className="mt-3 space-y-2 text-xs">
                  <p className="font-semibold">Paid: {buyer.paidPaymentCount} · Total: ₹{(buyer.totalPaymentAmountPaise / 100).toLocaleString("en-IN")}</p>
                  {buyer.payments.length === 0 ? <p className="text-muted">No payment records.</p> : buyer.payments.map((payment) => (
                    <div key={payment.id} className="border-t border-line pt-2">
                      <p>{payment.purpose} · {payment.status} · ₹{(payment.amountPaise / 100).toLocaleString("en-IN")}</p>
                      <p className="text-muted">{payment.provider} · {asDate(payment.createdAt).toLocaleString()}</p>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-line bg-elevated p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>;
}

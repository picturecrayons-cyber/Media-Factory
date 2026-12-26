import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { getAdminPaymentReconciliation } from "@/lib/bridge/payment-reconciliation";

export const Route = createFileRoute("/admin/finance")({ component: SuperAdminFinance });

function money(paise: number | null | undefined, currency = "INR") {
  if (paise == null || !Number.isFinite(paise)) return "NOT AVAILABLE";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

function date(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function statusLabel(value: string) {
  return value.replaceAll("_", " ").toLowerCase();
}

function SuperAdminFinance() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Finance & payments">
          <FinanceBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function FinanceBody() {
  const [search, setSearch] = useState("");
  const reportQ = useQuery({
    queryKey: ["super-admin-payment-reconciliation"],
    queryFn: () => getAdminPaymentReconciliation(),
    retry: false,
    refetchInterval: 60_000,
  });
  const report = reportQ.data;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !report) return report?.reconciled ?? [];
    return report.reconciled.filter((item) =>
      [item.reference, item.orderReference, item.purpose, item.reconciliation, item.providerStatus]
        .filter(Boolean).some((value) => String(value).toLowerCase().includes(q))
    );
  }, [report, search]);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Super Admin · Finance & Payments</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">Razorpay reconciliation</h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
              Read-only comparison of Bridge payment records with the latest Razorpay payment page.
              This desk does not mark payments paid, change balances, capture, refund, settle, or grant access.
            </p>
          </div>
          <button type="button" onClick={() => void reportQ.refetch()} disabled={reportQ.isFetching}
            className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {reportQ.isFetching ? "Checking…" : "Refresh"}
          </button>
        </div>
      </section>

      {reportQ.isError ? (
        <section role="alert" className="rounded-xl border border-line bg-surface p-5">
          <h3 className="font-semibold">Payment report unavailable</h3>
          <p className="mt-1 text-sm text-muted">The protected payment report could not be loaded. No payment or account data was changed.</p>
          <button type="button" onClick={() => void reportQ.refetch()} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold">Retry</button>
        </section>
      ) : null}

      {reportQ.isPending ? <p className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">Loading verified payment records…</p> : null}

      {report ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Payment reconciliation summary">
            <Metric label="Bridge payment records" value={String(report.internalRecordCount)} note="Latest 250 internal records" />
            <Metric label="Razorpay payments checked" value={String(report.providerPaymentCount)} note={report.providerStatus === "CONNECTED" ? "Latest provider page" : report.providerStatus} />
            <Metric label="Captured in checked page" value={report.providerStatus === "CONNECTED" ? money(report.capturedGrossPaise) : "NOT AVAILABLE"} note={report.providerStatus === "CONNECTED" ? report.capturedCount + " captured payment records in fetched page" : "Razorpay source not verified"} />
            <Metric label="Unmatched / ambiguous" value={String(report.unmatchedProviderCount)} note="Requires verified account mapping" />
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Provider payment reconciliation</h3>
                <p className="mt-1 text-sm text-muted">Payment references are masked. Personal payer details are not displayed.</p>
              </div>
              <input aria-label="Search reconciliation records" value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Search purpose or status" className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm sm:w-64" />
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-2 py-3">Payment ref</th>
                    <th className="px-2 py-3">Purpose</th>
                    <th className="px-2 py-3">Amount</th>
                    <th className="px-2 py-3">Razorpay status</th>
                    <th className="px-2 py-3">Bridge status</th>
                    <th className="px-2 py-3">Reconciliation</th>
                    <th className="px-2 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filtered.map((item, index) => (
                    <tr key={item.reference + ":" + item.orderReference + ":" + index}>
                      <td className="px-2 py-3 font-mono text-xs">{item.reference ?? "—"}</td>
                      <td className="px-2 py-3">{item.purpose ?? "Unmatched provider payment"}</td>
                      <td className="px-2 py-3 tabular-nums">{money(item.amountPaise, item.currency)}</td>
                      <td className="px-2 py-3">{item.providerStatus}</td>
                      <td className="px-2 py-3">{item.internalStatus ?? "—"}</td>
                      <td className="px-2 py-3"><span className="rounded-full border border-line px-2 py-1 text-xs">{statusLabel(item.reconciliation)}</span></td>
                      <td className="px-2 py-3 text-xs text-muted">{date(item.providerCreatedAt)}</td>
                    </tr>
                  ))}
                  {filtered.length === 0 ? <tr><td colSpan={7} className="px-2 py-8 text-center text-muted">No records match this search.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-display text-xl font-semibold">Bridge records not matched in the recent provider page</h3>
            <p className="mt-1 text-sm text-muted">This is not proof of non-payment. Razorpay lookup is limited to the latest 100 records.</p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
                  <tr><th className="px-2 py-3">Order ref</th><th className="px-2 py-3">Purpose</th><th className="px-2 py-3">Amount</th><th className="px-2 py-3">Bridge status</th><th className="px-2 py-3">Reconciliation</th><th className="px-2 py-3">Created</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {report.internal.filter((item) => item.reconciliation === "NOT_FOUND_IN_RECENT_PROVIDER_PAGE").slice(0, 100).map((item, index) => (
                    <tr key={(item.orderReference ?? "no-order") + ":" + index}>
                      <td className="px-2 py-3 font-mono text-xs">{item.orderReference ?? "—"}</td>
                      <td className="px-2 py-3">{item.purpose}</td>
                      <td className="px-2 py-3 tabular-nums">{money(item.amountPaise, item.currency)}</td>
                      <td className="px-2 py-3">{item.internalStatus}</td>
                      <td className="px-2 py-3">Not found in recent page</td>
                      <td className="px-2 py-3 text-xs text-muted">{date(item.createdAt)}</td>
                    </tr>
                  ))}
                  {report.internal.every((item) => item.reconciliation !== "NOT_FOUND_IN_RECENT_PROVIDER_PAGE") ? (
                    <tr><td colSpan={6} className="px-2 py-8 text-center text-muted">All displayed Bridge records matched the checked provider page.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">
            <p><strong className="text-fg">Source limits:</strong> Razorpay page {report.providerPageSize}/{report.providerPageLimit}; Bridge records {report.internalRecordCount}/{report.internalRecordLimit}. This is a recent-page reconciliation, not a complete historical statement or bank-settlement confirmation.</p>
            <p className="mt-2">Provider status: {report.providerStatus} · Last checked: {date(report.providerCheckedAt ?? report.checkedAt)} · Amount/currency mismatches: {report.mismatchCount}.</p>
          </section>
        </>
      ) : null}
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-2 break-words font-display text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </section>
  );
}

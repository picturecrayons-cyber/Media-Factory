import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { getBusinessRevenueOverview } from "@/lib/bridge/business-revenue";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/admin/business-revenue")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: BusinessRevenuePage,
});

function BusinessRevenuePage() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Business & Revenue">
          <BusinessRevenueBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function BusinessRevenueBody() {
  const titlesQ = useQuery({
    queryKey: ["bridge-business-revenue-titles"],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const revenueQ = useQuery({
    queryKey: ["bridge-business-revenue-overview"],
    queryFn: () => getBusinessRevenueOverview({ data: {} }),
    retry: 1,
  });

  const titles = titlesQ.data?.titles ?? [];
  const count = (statuses: string[]) =>
    titles.filter((title) => statuses.includes(title.status)).length;
  const loadingTitles = titlesQ.isPending || titlesQ.isError;
  const loadingRevenue = revenueQ.isPending || revenueQ.isError;

  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">
          StreamVista OPC PVT LTD · Internal control
        </p>
        <p className="text-sm text-muted">
          Read-only overview · Source-backed records only · No approvals, publishing or payments
        </p>
      </section>

      <section aria-labelledby="business-pipeline" className="space-y-3">
        <div>
          <h2 id="business-pipeline" className="font-display text-xl font-semibold">Business pipeline</h2>
          <p className="text-xs text-muted">Counts reflect the title records returned by the authorized Bridge catalog.</p>
        </div>
        {titlesQ.isError ? (
          <p role="alert" className="text-sm text-accent">Business pipeline unavailable. No zero counts are assumed.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Title records" value={loadingTitles ? "…" : String(titles.length)} />
            <Metric label="Rights review" value={loadingTitles ? "…" : String(count(["RIGHTS_REVIEW"]))} />
            <Metric label="Licensing ready" value={loadingTitles ? "…" : String(count(["LICENSING_READY"]))} />
            <Metric label="Licensed / delivered" value={loadingTitles ? "…" : String(count(["LICENSED", "DELIVERED"]))} />
          </div>
        )}
        <p className="text-xs text-muted">
          These are workflow counts, not proof of ownership, an upstream distribution mandate, a valid Loop license or consumer playback authorization.
        </p>
      </section>

      <section aria-labelledby="revenue-overview" className="space-y-3">
        <div>
          <h2 id="revenue-overview" className="font-display text-xl font-semibold">Revenue overview</h2>
          <p className="text-xs text-muted">Deduplicated captured / processed Loop payment events. Amount totals include only events with numeric INR amount evidence.</p>
        </div>
        {revenueQ.isError ? (
          <p role="alert" className="text-sm text-accent">Revenue source unavailable. No zero revenue is assumed.</p>
        ) : !revenueQ.data ? (
          <p className="text-sm text-muted">Loading revenue source…</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label="Captured receipt events" value={String(revenueQ.data.capturedReceiptCount)} />
              <Metric label="Known INR captured amount" value={formatINRPaise(revenueQ.data.knownInrAmountPaise)} />
              <Metric label="Amount evidence missing" value={String(revenueQ.data.missingAmountCount)} />
              <Metric label="Non-INR / currency unknown" value={String(revenueQ.data.nonInrReceiptCount)} />
            </div>
            {revenueQ.data.capturedReceiptCount === 0 ? (
              <p className="text-sm text-muted">No matching captured receipts found. This does not prove payment-system failure.</p>
            ) : null}
          </>
        )}
        <div className="rounded-xl border border-line p-4">
          <h3 className="font-semibold">Reconciliation & payout controls</h3>
          <ul className="mt-2 space-y-2 text-sm text-muted">
            <li>Refunds, provider fees, taxes and signed revenue-share calculations: NOT RECONCILED.</li>
            <li>Subscription revenue: NOT VERIFIED by this TVOD event summary.</li>
            <li>External settlement / payout: NOT VERIFIED; no payout is implied by captured receipts.</li>
          </ul>
          <p className="mt-3 text-xs text-muted">
            This dashboard is read-only. It does not approve rights, issue mandates or licenses, publish to Loop, authorize playback, record settlement evidence or initiate payments.
          </p>
        </div>
      </section>
    </div>
  );
}

function formatINRPaise(value: string) {
  try {
    const paise = BigInt(value || "0");
    const rupees = (paise / 100n).toLocaleString("en-IN");
    const cents = (paise % 100n).toString().padStart(2, "0");
    return `₹${rupees}.${cents}`;
  } catch {
    return "NOT VERIFIED";
  }
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

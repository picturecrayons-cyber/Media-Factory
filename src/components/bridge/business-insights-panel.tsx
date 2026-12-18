import { useQuery } from "@tanstack/react-query";
import { getBusinessInsights } from "@/lib/bridge/session";

function money(paise: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

function RevenueBars({ rows }: { rows: Array<{ month: string; amountPaise: number }> }) {
  const max = Math.max(1, ...rows.map((row) => row.amountPaise));
  const hasData = rows.some((row) => row.amountPaise > 0);

  if (!hasData) {
    return <p className="text-sm text-muted">No verified licensing receipts are recorded for the last 12 months.</p>;
  }

  return (
    <div className="space-y-3" role="img" aria-label="Monthly verified net licensing receipts bar chart">
      <div className="flex h-40 items-end gap-2 border-b border-line pb-1">
        {rows.map((row) => (
          <div key={row.month} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <div
              className="mx-auto w-full max-w-8 rounded-t bg-accent"
              style={{ height: `${Math.max(2, (row.amountPaise / max) * 100)}%` }}
              title={`${row.month}: ${money(row.amountPaise)}`}
            />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-6 gap-1 text-center text-[10px] text-muted sm:grid-cols-12">
        {rows.map((row) => (
          <span key={row.month}>{row.month.slice(5)}</span>
        ))}
      </div>
    </div>
  );
}

export function BusinessInsightsPanel({
  heading,
  description,
}: {
  heading: string;
  description: string;
}) {
  const query = useQuery({
    queryKey: ["bridge-business-insights"],
    queryFn: () => getBusinessInsights(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });

  if (query.isPending) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-label={heading}>
        <h2 className="font-display text-lg font-semibold">{heading}</h2>
        <p className="mt-2 text-sm text-muted">Loading verified financial records…</p>
      </section>
    );
  }

  if (query.isError || !query.data) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-label={heading}>
        <h2 className="font-display text-lg font-semibold">{heading}</h2>
        <p className="mt-1 text-sm text-muted">{description}</p>
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">Financial records could not be loaded. No revenue values are being estimated.</p>
          <button type="button" onClick={() => void query.refetch()} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Retry</button>
        </div>
      </section>
    );
  }

  const data = query.data;
  const received = data.licensing.verifiedNetReceiptsPaise + data.licensing.settledRevenuePaise;
  const pending = data.licensing.pendingCreatorPayablePaise + data.serviceShare.pendingPaise;

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-label={heading}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Financial performance</p>
          <h2 className="mt-1 font-display text-xl font-semibold">{heading}</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-medium text-muted">Verified records only</span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className="rounded-xl border border-line bg-bg p-4">
          <p className="text-xs text-muted">Verified licensing receipts</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{money(data.licensing.verifiedNetReceiptsPaise)}</p>
          <p className="mt-1 text-[11px] text-muted">Net amounts in verified receipts</p>
        </article>
        <article className="rounded-xl border border-line bg-bg p-4">
          <p className="text-xs text-muted">Settled film revenue</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{money(data.licensing.settledRevenuePaise)}</p>
          <p className="mt-1 text-[11px] text-muted">Title settlements marked settled</p>
        </article>
        <article className="rounded-xl border border-line bg-bg p-4">
          <p className="text-xs text-muted">Paid service share</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{money(data.serviceShare.paidPaise)}</p>
          <p className="mt-1 text-[11px] text-muted">Paid service settlement lines</p>
        </article>
        <article className="rounded-xl border border-line bg-bg p-4">
          <p className="text-xs text-muted">Pending allocations</p>
          <p className="mt-2 text-xl font-semibold tabular-nums">{money(pending)}</p>
          <p className="mt-1 text-[11px] text-muted">Not yet paid; not counted as income</p>
        </article>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-xl border border-line p-4">
          <div className="mb-4">
            <h3 className="font-semibold">Monthly verified licensing receipts</h3>
            <p className="text-xs text-muted">Last 12 months · INR</p>
          </div>
          <RevenueBars rows={data.licensing.monthlyVerifiedNetReceipts} />
        </div>
        <div className="rounded-xl border border-line p-4">
          <h3 className="font-semibold">Revenue by film</h3>
          <p className="mt-1 text-xs text-muted">Verified licensing receipts only</p>
          {data.licensing.byTitle.length ? (
            <div className="mt-3 space-y-3">
              {data.licensing.byTitle.map((title) => {
                const max = Math.max(1, ...data.licensing.byTitle.map((item) => item.verifiedNetReceiptsPaise));
                return (
                  <div key={title.titleId}>
                    <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium">{title.titleName}</span>
                      <span className="shrink-0 tabular-nums text-muted">{money(title.verifiedNetReceiptsPaise)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-elevated">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, (title.verifiedNetReceiptsPaise / max) * 100)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted">No verified film revenue is recorded yet.</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <div>
          <p className="text-sm font-medium">Payouts received</p>
          <p className="text-xs text-muted">Payout requests marked paid</p>
        </div>
        <p className="text-lg font-semibold tabular-nums">{money(data.payouts.paidPaise)}</p>
      </div>
      <p className="text-xs leading-5 text-muted">
        Contract values, draft quotes, estimates and unverified statements are excluded. Pending allocations are shown separately and are not income. Payouts and revenue are separate accounting measures; do not add them together.
      </p>
    </section>
  );
}

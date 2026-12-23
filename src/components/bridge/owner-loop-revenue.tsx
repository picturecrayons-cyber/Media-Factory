import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTitleRevenue } from "@/lib/bridge/workflow";
import { listOwnChannelStatus } from "@/lib/bridge/channel-listings";
import { listTitles } from "@/lib/bridge/titles";

const money = (paise: number | null | undefined) =>
  paise == null ? "Pending verification" : new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
  }).format(paise / 100);

const monthLabel = (date: Date) => new Intl.DateTimeFormat("en-IN", {
  month: "short", year: "2-digit",
}).format(date);

export function OwnerLoopRevenue({ userId }: { userId: string }) {
  const dashboardQ = useQuery({
    queryKey: ["owner-loop-revenue", userId],
    staleTime: 60_000,
    retry: 1,
    queryFn: async () => {
      const [catalog, channel] = await Promise.all([listTitles(), listOwnChannelStatus()]);
      if (!channel.available) return { available: false as const, films: [] };
      const owned = new Map(catalog.titles.map((title) => [title.id, title]));
      const published = channel.titles.filter((entry) => entry.loopPublished && owned.has(entry.titleId));
      const films = await Promise.all(published.map(async (entry) => {
        const title = owned.get(entry.titleId)!;
        const revenue = await getTitleRevenue({ data: { titleId: entry.titleId } }).catch(() => null);
        return { id: entry.titleId, name: title.name, language: title.language, year: title.year, revenue };
      }));
      return { available: true as const, films };
    },
  });

  const receipts = useMemo(() => (dashboardQ.data?.films ?? []).flatMap((film) =>
    (film.revenue?.receipts ?? []).map((receipt) => ({ ...receipt, titleName: film.name })),
  ).sort((a, b) => new Date(b.purchasedAt).getTime() - new Date(a.purchasedAt).getTime()), [dashboardQ.data]);

  const verifiedReceipts = receipts.filter((r) => r.amountPaise !== null);
  const splitReceipts = verifiedReceipts.filter((r) =>
    r.grossProducerSharePaise !== null && r.grossLoopCommissionPaise !== null,
  );
  const capturedTotal = verifiedReceipts.reduce((sum, r) => sum + (r.amountPaise ?? 0), 0);
  const ownerGross = splitReceipts.reduce((sum, r) => sum + (r.grossProducerSharePaise ?? 0), 0);
  const loopGross = splitReceipts.reduce((sum, r) => sum + (r.grossLoopCommissionPaise ?? 0), 0);

  const chart = useMemo(() => {
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
      return { key: `${date.getFullYear()}-${date.getMonth()}`, label: monthLabel(date), owner: 0, loop: 0 };
    });
    const byKey = new Map(months.map((month) => [month.key, month]));
    for (const receipt of splitReceipts) {
      const date = new Date(receipt.purchasedAt);
      const month = byKey.get(`${date.getFullYear()}-${date.getMonth()}`);
      if (month) {
        month.owner += receipt.grossProducerSharePaise ?? 0;
        month.loop += receipt.grossLoopCommissionPaise ?? 0;
      }
    }
    return months;
  }, [splitReceipts]);
  const maxChart = Math.max(1, ...chart.map((m) => m.owner + m.loop));

  if (dashboardQ.isPending) {
    return <section className="mb-6 rounded-2xl border border-line bg-surface p-5"><p className="text-sm text-muted">Loading your Loop titles and rental receipts…</p></section>;
  }
  if (dashboardQ.isError) {
    return <section className="mb-6 rounded-2xl border border-line bg-surface p-5"><h2 className="font-display text-xl font-semibold">Crayons Loop earnings</h2><p className="mt-2 text-sm text-muted">We could not load your verified Loop earnings. Your films and payment records have not been changed.</p><button type="button" onClick={() => void dashboardQ.refetch()} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold">Try again</button></section>;
  }

  return (
    <section aria-label="Crayons Loop films and earnings" className="mb-6 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Owner dashboard</p><h2 className="font-display text-2xl font-semibold">Your films on Crayons Loop</h2><p className="mt-1 text-sm text-muted">Published titles and captured rental receipts from your own films.</p></div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">{dashboardQ.data?.films.length ?? 0} title(s) live</span>
      </div>

      {dashboardQ.data?.available === false ? (
        <div className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">Loop publication status is temporarily unavailable. No title is assumed to be live.</div>
      ) : dashboardQ.data?.films.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {dashboardQ.data.films.map((film) => (
            <article key={film.id} className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate font-display text-lg font-semibold">{film.name}</h3><p className="mt-1 text-xs text-muted">{[film.language, film.year].filter(Boolean).join(" · ")}</p></div><span className="shrink-0 rounded-full bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">On Loop</span></div>
              <p className="mt-3 text-sm text-muted">Captured rentals: <strong className="text-fg">{film.revenue?.receipts.length ?? "—"}</strong></p>
              <p className="mt-1 text-sm text-muted">Rights-holder gross share: <strong className="text-fg">{(() => { const shares = (film.revenue?.receipts ?? []).filter((r) => r.grossProducerSharePaise !== null); return shares.length ? money(shares.reduce((sum, r) => sum + (r.grossProducerSharePaise ?? 0), 0)) : "Pending verification"; })()}</strong></p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-line bg-surface p-5 text-sm text-muted">No Loop-published films are currently linked to this owner account.</div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Verified captured rentals</p><p className="mt-1 font-display text-2xl font-semibold">{money(capturedTotal)}</p><p className="mt-1 text-xs text-muted">{verifiedReceipts.length} payment(s)</p></article>
        <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Rights-holder gross share</p><p className="mt-1 font-display text-2xl font-semibold">{money(ownerGross)}</p><p className="mt-1 text-xs text-muted">Only where approved split is evidenced</p></article>
        <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Loop gross share</p><p className="mt-1 font-display text-2xl font-semibold">{money(loopGross)}</p><p className="mt-1 text-xs text-muted">Before fees, taxes and refunds</p></article>
      </div>

      <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-display text-lg font-semibold">Monthly rental revenue</h3><p className="text-xs text-muted">Gross split from verified captured payments · last 6 months</p></div><div className="flex flex-wrap gap-3 text-xs text-muted"><span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-accent" /> Rights holder</span><span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-sky-500" /> Loop</span></div></div>
        <div className="mt-5 space-y-3">
          {chart.map((month) => {
            const total = month.owner + month.loop;
            return <div key={month.key} className="grid grid-cols-[4.5rem_1fr_5rem] items-center gap-2 text-xs"><span className="text-muted">{month.label}</span><div className="flex h-5 overflow-hidden rounded-full bg-elevated" role="img" aria-label={`${month.label}: rights holder ${money(month.owner)}, Loop ${money(month.loop)}`}>{total > 0 ? <><span className="h-full bg-accent" style={{ width: `${month.owner / maxChart * 100}%` }} /><span className="h-full bg-sky-500" style={{ width: `${month.loop / maxChart * 100}%` }} /></> : null}</div><span className="text-right font-semibold tabular-nums">{money(total)}</span></div>;
          })}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4"><div><h3 className="font-display text-lg font-semibold">Rental receipts</h3><p className="text-xs text-muted">Captured payments only · latest 200 per title</p></div><span className="rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-muted">Reconciliation pending</span></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-elevated text-xs text-muted"><tr><th className="px-4 py-3 font-semibold">Film / Date</th><th className="px-4 py-3 font-semibold">Payment</th><th className="px-4 py-3 text-right font-semibold">Captured</th><th className="px-4 py-3 text-right font-semibold">Rights holder gross</th><th className="px-4 py-3 text-right font-semibold">Loop gross</th></tr></thead><tbody>{receipts.length ? receipts.map((r) => <tr key={r.paymentId} className="border-t border-line"><td className="px-4 py-3"><strong className="block">{r.titleName}</strong><span className="text-xs text-muted">{new Date(r.purchasedAt).toLocaleString("en-IN")}</span></td><td className="px-4 py-3 font-mono text-xs">{r.paymentId}</td><td className="px-4 py-3 text-right tabular-nums">{money(r.amountPaise)}</td><td className="px-4 py-3 text-right tabular-nums">{money(r.grossProducerSharePaise)}</td><td className="px-4 py-3 text-right tabular-nums">{money(r.grossLoopCommissionPaise)}</td></tr>) : <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">No captured rental receipts are available for your Loop films yet.</td></tr>}</tbody></table>
        </div>
        <p className="border-t border-line px-4 py-3 text-xs text-muted">Gross shares are not a payout statement. Refunds, chargebacks, payment fees and tax must be reconciled before settlement. Payments without a verified historical split are excluded from share totals and shown as pending verification.</p>
      </div>
    </section>
  );
}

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
        // A failed revenue read is NOT zero revenue: keep it explicit so
        // totals are never presented as ₹0 / complete on a read failure.
        const revenue = await getTitleRevenue({ data: { titleId: entry.titleId } }).catch(() => null);
        return { id: entry.titleId, name: title.name, language: title.language, year: title.year, revenue, revenueUnavailable: revenue === null };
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
  // getTitleRevenue returns at most 200 receipts per title (server limit),
  // so a title at the cap may have more payments than shown: sample totals
  // must not be presented as complete totals.
  const revenueReadFailed = (dashboardQ.data?.films ?? []).some((film) => film.revenueUnavailable);
  const revenueTruncated = (dashboardQ.data?.films ?? []).some((film) => (film.revenue?.receipts.length ?? 0) >= 200);
  const totalsIncomplete = revenueReadFailed || revenueTruncated;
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
  const showChart = splitReceipts.length > 0 && !revenueReadFailed && !revenueTruncated;

  if (dashboardQ.isPending) {
    return <section className="mb-6 rounded-2xl border border-line bg-surface p-5"><p className="text-sm text-muted">Loading your Loop titles and rental receipts…</p></section>;
  }
  if (dashboardQ.isError) {
    return <section className="mb-6 rounded-2xl border border-line bg-surface p-5"><h2 className="font-display text-xl font-semibold">Crayons Loop earnings</h2><p className="mt-2 text-sm text-muted">We could not load your verified Loop earnings. Your films and payment records have not been changed.</p><button type="button" onClick={() => void dashboardQ.refetch()} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold">Try again</button></section>;
  }

  const filmsLive = dashboardQ.data?.films.length ?? 0;
  return (
    <section aria-label="Crayons Loop films and earnings" className="mb-6 rounded-2xl border border-line bg-surface p-4">
      {/* Front is one line; chart, receipts and payment IDs live
          behind View earnings, never on the dashboard front. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold">Your films on Crayons Loop</h2>
          <p className="mt-1 text-sm text-muted">
            {dashboardQ.data?.available === false
              ? "Loop publication status is temporarily unavailable. No title is assumed to be live."
              : `${filmsLive} film${filmsLive === 1 ? "" : "s"} live · Captured ${totalsIncomplete ? "Incomplete" : money(capturedTotal)} · Your share ${totalsIncomplete ? "Incomplete" : money(ownerGross)}${totalsIncomplete ? " — totals incomplete, see View earnings" : ""}`}
          </p>
        </div>
      </div>
      <details className="group mt-3">
        <summary className="cursor-pointer list-none text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline [&::-webkit-details-marker]:hidden">
          View earnings <span className="group-open:hidden">↓</span><span className="hidden group-open:inline">↑</span>
        </summary>
        <div className="mt-4 space-y-4">

      {dashboardQ.data?.available === false ? (
        <div className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">Loop publication status is temporarily unavailable. No title is assumed to be live.</div>
      ) : dashboardQ.data?.films.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {dashboardQ.data.films.map((film) => (
            <article key={film.id} className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate font-display text-lg font-semibold">{film.name}</h3><p className="mt-1 text-xs text-muted">{[film.language, film.year].filter(Boolean).join(" · ")}</p></div><span className="shrink-0 rounded-full bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">On Loop</span></div>
              <p className="mt-3 text-sm text-muted">Captured rentals: <strong className="text-fg">{film.revenueUnavailable ? "Unavailable — could not be loaded" : (film.revenue?.receipts.length ?? 0) >= 200 ? "200+ shown (more may exist)" : film.revenue?.receipts.length ?? "—"}</strong></p>
              <p className="mt-1 text-sm text-muted">Rights-holder gross share: <strong className="text-fg">{(() => { const shares = (film.revenue?.receipts ?? []).filter((r) => r.grossProducerSharePaise !== null); return film.revenueUnavailable || (film.revenue?.receipts.length ?? 0) >= 200 ? "Incomplete — pending verification" : shares.length ? money(shares.reduce((sum, r) => sum + (r.grossProducerSharePaise ?? 0), 0)) : "Pending verification"; })()}</strong></p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-line bg-surface p-5 text-sm text-muted">No Loop-published films are currently linked to this owner account.</div>
      )}

      {totalsIncomplete ? (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-muted">
          {revenueReadFailed ? "Revenue for one or more films could not be loaded, so totals below are incomplete — they are not ₹0. " : ""}
          {revenueTruncated ? "One or more films reached the 200-receipt display limit, so totals below cover only the receipts shown and may understate actual revenue. " : ""}
          Full totals require the complete reconciled statement.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Verified captured rentals</p><p className="mt-1 font-display text-2xl font-semibold">{totalsIncomplete ? "Incomplete" : money(capturedTotal)}</p><p className="mt-1 text-xs text-muted">{verifiedReceipts.length} payment(s){totalsIncomplete ? " shown" : ""}</p></article>
        <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Rights-holder gross share</p><p className="mt-1 font-display text-2xl font-semibold">{totalsIncomplete ? "Incomplete" : money(ownerGross)}</p><p className="mt-1 text-xs text-muted">Only where approved split is evidenced</p></article>
        <article className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Loop gross share</p><p className="mt-1 font-display text-2xl font-semibold">{totalsIncomplete ? "Incomplete" : money(loopGross)}</p><p className="mt-1 text-xs text-muted">Before fees, taxes and refunds</p></article>
      </div>

      <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-display text-lg font-semibold">Monthly rental revenue</h3><p className="text-xs text-muted">Gross split from verified captured payments · last 6 months{totalsIncomplete ? " · incomplete sample" : ""}</p></div><div className="flex flex-wrap gap-3 text-xs text-muted"><span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-accent" /> Rights holder</span><span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-sky-500" /> Loop</span></div></div>
        <div className="mt-5 space-y-3">
          {!showChart ? (
            <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
              {revenueReadFailed ? "Monthly revenue is hidden until every film receipt source loads successfully." : revenueTruncated ? "Monthly totals are hidden because the receipt sample is capped. Open the reconciled statement for complete figures." : "No verified monthly split is available yet. This is not a zero-revenue report."}
            </p>
          ) : chart.map((month) => {
            const total = month.owner + month.loop;
            return <div key={month.key} className="grid grid-cols-[4.5rem_1fr_5rem] items-center gap-2 text-xs"><span className="text-muted">{month.label}</span><div className="flex h-5 overflow-hidden rounded-full bg-elevated" role="img" aria-label={`${month.label}: rights holder ${money(month.owner)}, Loop ${money(month.loop)}`}>{total > 0 ? <><span className="h-full bg-accent" style={{ width: `${month.owner / maxChart * 100}%` }} /><span className="h-full bg-sky-500" style={{ width: `${month.loop / maxChart * 100}%` }} /></> : null}</div><span className="text-right font-semibold tabular-nums">{money(total)}</span></div>;
          })}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4"><div><h3 className="font-display text-lg font-semibold">Rental receipts</h3><p className="text-xs text-muted">Captured payments only · up to 200 shown per title{revenueTruncated ? " · more may exist" : ""}</p></div><span className="rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-muted">Reconciliation pending</span></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-elevated text-xs text-muted"><tr><th className="px-4 py-3 font-semibold">Film / Date</th><th className="px-4 py-3 font-semibold">Payment</th><th className="px-4 py-3 text-right font-semibold">Captured</th><th className="px-4 py-3 text-right font-semibold">Rights holder gross</th><th className="px-4 py-3 text-right font-semibold">Loop gross</th></tr></thead><tbody>{receipts.length ? receipts.map((r) => <tr key={r.paymentId} className="border-t border-line"><td className="px-4 py-3"><strong className="block">{r.titleName}</strong><span className="text-xs text-muted">{new Date(r.purchasedAt).toLocaleString("en-IN")}</span></td><td className="px-4 py-3 font-mono text-xs">{r.paymentId}</td><td className="px-4 py-3 text-right tabular-nums">{money(r.amountPaise)}</td><td className="px-4 py-3 text-right tabular-nums">{money(r.grossProducerSharePaise)}</td><td className="px-4 py-3 text-right tabular-nums">{money(r.grossLoopCommissionPaise)}</td></tr>) : <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">{revenueReadFailed ? "Receipts could not be loaded for one or more films. This does not mean there are no payments." : "No captured rental receipts are available for your Loop films yet."}</td></tr>}</tbody></table>
        </div>
        <p className="border-t border-line px-4 py-3 text-xs text-muted">Gross shares are not a payout statement. Refunds, chargebacks, payment fees and tax must be reconciled before settlement. Payments without a verified historical split are excluded from share totals and shown as pending verification.</p>
      </div>
        </div>
      </details>
    </section>
  );
}

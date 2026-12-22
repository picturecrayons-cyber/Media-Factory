import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { revenueProductsFor, type RevenueAudience } from "@/lib/bridge/revenue-catalog";
import { requestRevenueQuote } from "@/lib/bridge/revenue-requests";
import { MyPaidPlanBadge } from "@/components/bridge/paid-plan-desk";

// Dashboard revenue catalogue: services and add-ons with one-click quote
// requests. Prices are founder-to-confirm, so every item is honestly
// "Quote on enquiry" — no checkout is offered for unpriced items. The
// request lands in the Super Admin Business Enquiries queue.

export function RevenueCatalogue({ audience }: { audience: RevenueAudience }) {
  const products = revenueProductsFor(audience);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? products : products.slice(0, 6);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (productCode: string) => requestRevenueQuote({ data: { productCode, note: "" } }),
    onSuccess: (_data, productCode) => { setSent((s) => ({ ...s, [productCode]: true })); setError(""); },
    onError: (e) => setError(e instanceof Error ? e.message : "Request failed. Please retry."),
  });
  if (!products.length) {
    if (audience === "buyer") return <section aria-label="Buyer commercial access" className="mb-6 rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">Buyer access</h2><p className="mt-1 text-sm text-muted">No access fee. Only titles and deal-room records explicitly mapped to your verified account appear here. Defined delivery services are quoted separately when requested.</p></section>;
    if (audience === "investor") return <section aria-label="Investor commercial access" className="mb-6 rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">Investor access</h2><p className="mt-1 text-sm text-muted">No access fee and no paid priority. Only approved opportunities mapped to your verified account are shown; access does not promise investment returns.</p></section>;
    return null;
  }
  return (
    <section aria-label="Services and add-ons" className="mb-6">
      <MyPaidPlanBadge />
      <div className="mb-3 flex scroll-mt-24 items-end justify-between gap-3" id="services">
        <span>
          <span className="block font-display text-lg font-semibold">Services &amp; add-ons</span>
          <span className="block text-xs text-muted">One click requests a quote — Bridge replies with scope and price before you pay anything.</span>
        </span>
        <span className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">Quote on enquiry</span>
      </div>
      <>
      {error ? <p role="alert" className="mb-3 rounded-xl border border-line bg-surface p-3 text-sm">{error}</p> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((p) => (
          <article key={p.code} className="flex min-h-36 flex-col rounded-2xl border border-line bg-surface p-4">
            <span className="flex items-start justify-between gap-3">
              <strong className="font-display text-base">{p.name}</strong>
              <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">Quote</span>
            </span>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">{p.benefit}</p>
            <p className="mt-2 text-xs font-medium text-muted">Quote basis: {p.unitLabel}</p>
            {p.stages ? (
              <ol aria-label={`${p.name} stages`} className="mt-3 flex flex-wrap gap-1.5">
                {p.stages.map((stage, i) => (
                  <li key={stage} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${i === 0 ? "border-accent text-accent" : "border border-line text-muted"}`}>{stage}</li>
                ))}
              </ol>
            ) : null}
            {p.stages ? <p className="mt-2 text-xs text-muted">{sent[p.code] ? "Requested — Bridge will prepare your quote. Tracking starts once you accept it." : "Stage tracking starts once you accept the scoped quote."}</p> : null}
            <button
              type="button"
              disabled={sent[p.code] || mutation.isPending}
              onClick={() => mutation.mutate(p.code)}
              className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full border border-line px-4 text-sm font-semibold text-muted transition hover:border-accent hover:text-fg disabled:opacity-60"
            >
              {sent[p.code] ? "Quote requested ✓" : "Request quote"}
            </button>
          </article>
        ))}
      </div>
      {products.length > 6 ? (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}
          className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full border border-line px-4 text-sm font-semibold text-muted transition hover:border-accent hover:text-fg">
          {showAll ? "Show fewer services" : `Show all ${products.length} services`}
        </button>
      ) : null}
      </>
    </section>
  );
}

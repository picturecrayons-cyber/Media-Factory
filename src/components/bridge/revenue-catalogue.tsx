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
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (productCode: string) => requestRevenueQuote({ data: { productCode, note: "" } }),
    onSuccess: (_data, productCode) => { setSent((s) => ({ ...s, [productCode]: true })); setError(""); },
    onError: (e) => setError(e instanceof Error ? e.message : "Request failed. Please retry."),
  });
  if (!products.length) return null;
  return (
    <section aria-label="Services and add-ons" className="mb-6">
      <MyPaidPlanBadge />
      <button type="button" aria-expanded={open} onClick={(e) => { setOpen(!open); if (!open) e.currentTarget.scrollIntoView({ block: "start", behavior: "smooth" }); }}
        className="mb-3 flex min-h-11 scroll-mt-24 w-full items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 text-left">
        <span className="font-display text-lg font-semibold">Services &amp; add-ons</span>
        <span className="text-xs text-muted">Quote on enquiry · {open ? "Hide ▲" : "Show ▼"}</span>
      </button>
      {open ? (<>
      {error ? <p role="alert" className="mb-3 rounded-xl border border-line bg-surface p-3 text-sm">{error}</p> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {products.map((p) => (
          <article key={p.code} className="flex min-h-36 flex-col rounded-2xl border border-line bg-surface p-4">
            <span className="flex items-start justify-between gap-3">
              <strong className="font-display text-base">{p.name}</strong>
              <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">Quote</span>
            </span>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">{p.benefit}</p>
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
      </>) : null}
    </section>
  );
}

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { revenueProductsFor, type RevenueAudience } from "@/lib/bridge/revenue-catalog";
import { listMyRevenueRequests, requestRevenueQuote } from "@/lib/bridge/revenue-requests";
import { getCustomerRevenueRates } from "@/lib/bridge/revenue-pricing";
import { getMyCommercialActivity } from "@/lib/bridge/service-revenue";
import { MyPaidPlanBadge } from "@/components/bridge/paid-plan-desk";

// One catalogue, with role-filtered products and customer-safe rates from the
// existing server-controlled commercial engine. Never show costs or margins.
export function RevenueCatalogue({ audience }: { audience: RevenueAudience }) {
  const products = revenueProductsFor(audience);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const ratesQ = useQuery({
    queryKey: ["bridge-customer-revenue-rates", audience],
    queryFn: () => getCustomerRevenueRates(),
    retry: 1,
    staleTime: 60_000,
  });
  const requestsQ = useQuery({
    queryKey: ["bridge-my-revenue-requests"],
    queryFn: () => listMyRevenueRequests(),
    enabled: audience === "creator" || audience === "studio" || audience === "buyer",
    retry: 1,
  });
  const activityQ = useQuery({
    queryKey: ["bridge-my-commercial-activity"],
    queryFn: () => getMyCommercialActivity(),
    enabled: audience === "creator" || audience === "studio",
    retry: 1,
  });
  const rateByCode = useMemo(
    () => new Map((ratesQ.data?.rates ?? []).map((rate) => [rate.serviceCode, rate])),
    [ratesQ.data?.rates],
  );
  const mutation = useMutation({
    mutationFn: (productCode: string) => requestRevenueQuote({ data: { productCode, note: "" } }),
    onSuccess: async (_data, productCode) => {
      setSent((current) => ({ ...current, [productCode]: true }));
      setError("");
      await queryClient.invalidateQueries({ queryKey: ["bridge-my-revenue-requests"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Request failed. Please retry."),
  });

  if (!products.length) return null;
  const visible = showAll ? products : products.slice(0, 6);
  const formatMoney = (paise: number, currency: string) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(paise / 100);

  return (
    <section aria-label="Services and add-ons" className="mb-6">
      <MyPaidPlanBadge />
      <div className="mb-3 flex scroll-mt-24 items-end justify-between gap-3" id="services">
        <span>
          <span className="block font-display text-lg font-semibold">Services &amp; add-ons</span>
          <span className="block text-xs text-muted">Your account sees its relevant services. Active prices come from Bridge Finance; all other items need a scoped quote before payment.</span>
        </span>
        <span className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">INR · server rates</span>
      </div>
      {ratesQ.isError ? (
        <p role="status" className="mb-3 rounded-xl border border-line bg-surface p-3 text-sm text-muted">
          Live prices could not be loaded. No price is estimated here; request a quote or retry later.
        </p>
      ) : null}
      {error ? <p role="alert" className="mb-3 rounded-xl border border-line bg-surface p-3 text-sm">{error}</p> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((product) => {
          const componentRates = (product.serviceCodes ?? [])
            .map((code) => rateByCode.get(code))
            .filter((rate): rate is NonNullable<typeof rate> => Boolean(rate && rate.basePricePaise !== null && rate.currency));
          const missingCodes = (product.serviceCodes ?? []).filter((code) => {
            const rate = rateByCode.get(code);
            return !rate || rate.basePricePaise === null || !rate.currency;
          });
          const isFullyPriced = Boolean(product.serviceCodes?.length) && missingCodes.length === 0;
          return (
            <article key={product.code} className="flex min-h-36 flex-col rounded-2xl border border-line bg-surface p-4">
              <span className="flex items-start justify-between gap-3">
                <strong className="font-display text-base">{product.name}</strong>
                <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">
                  {product.priceStatus === "free_submission" ? "Free submission" : product.priceStatus === "review_required" ? "Access review" : isFullyPriced ? "Rates configured" : "Quote"}
                </span>
              </span>
              <p className="mt-2 flex-1 text-sm leading-6 text-muted">{product.benefit}</p>
              {componentRates.length ? (
                <div className="mt-3 space-y-1 rounded-xl bg-white p-3" aria-label={`${product.name} current rates`}>
                  {componentRates.map((rate) => (
                    <div key={rate.serviceCode} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                      <span className="text-muted">{rate.name} · {rate.unitLabel}</span>
                      <strong className="tabular-nums">{formatMoney(rate.basePricePaise!, rate.currency!)}</strong>
                      <span className="w-full text-right text-[10px] text-muted">{rate.fulfillmentStatus === "AVAILABLE" ? "Available" : rate.fulfillmentStatus === "LIMITED" ? "Limited availability" : rate.fulfillmentStatus === "PAUSED" ? "Temporarily paused" : "Availability not yet verified"}</span>
                    </div>
                  ))}
                  {missingCodes.length ? <p className="pt-1 text-xs text-muted">Other components require a scoped quote. Component rates are not added into a package total.</p> : null}
                </div>
              ) : product.priceStatus === "quote_on_enquiry" ? (
                <p className="mt-3 rounded-xl bg-white p-3 text-sm font-medium text-muted">
                  {ratesQ.isPending ? "Checking active rate…" : "No complete active rate card. Quote before payment."}
                </p>
              ) : product.priceStatus === "review_required" ? (
                <p className="mt-3 rounded-xl bg-white p-3 text-sm font-medium text-muted">
                  No access fee. Account and opportunity/title access remain subject to review.
                </p>
              ) : null}
              {product.stages ? (
                <ol aria-label={`${product.name} stages`} className="mt-3 flex flex-wrap gap-1.5">
                  {product.stages.map((stage, index) => (
                    <li key={stage} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${index === 0 ? "border-accent text-accent" : "border border-line text-muted"}`}>{stage}</li>
                  ))}
                </ol>
              ) : null}
              {product.priceStatus === "free_submission" ? (
                <Link to="/submit-film" className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full border border-line px-4 text-sm font-semibold text-muted hover:border-accent hover:text-fg">
                  Submit a film
                </Link>
              ) : product.priceStatus === "quote_on_enquiry" ? (
                <button
                  type="button"
                  disabled={sent[product.code] || mutation.isPending}
                  onClick={() => mutation.mutate(product.code)}
                  className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full border border-line px-4 text-sm font-semibold text-muted transition hover:border-accent hover:text-fg disabled:opacity-60"
                >
                  {sent[product.code] ? "Quote requested" : "Request scoped quote"}
                </button>
              ) : product.priceStatus === "review_required" ? (
                <p className="mt-3 text-xs text-muted">Use the access-review controls in your {audience} workspace.</p>
              ) : null}
              {product.stages ? <p className="mt-2 text-xs text-muted">{sent[product.code] ? "Requested — Bridge will prepare a scoped quote." : "Stage tracking starts once you accept the scoped quote."}</p> : null}
            </article>
          );
        })}
      </div>
      {products.length > 6 ? (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)}
          className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full border border-line px-4 text-sm font-semibold text-muted transition hover:border-accent hover:text-fg">
          {showAll ? "Show fewer services" : `Show all ${products.length} services`}
        </button>
      ) : null}
      {(audience === "creator" || audience === "studio" || audience === "buyer") ? (
        <section className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-5" aria-label="Your service requests">
          <h3 className="font-display text-lg font-semibold">Your service &amp; quotation requests</h3>
          <p className="mt-1 text-xs text-muted">Only requests submitted from this account are shown. Internal Admin notes and vendor costs are not visible.</p>
          {requestsQ.isPending ? <p className="mt-3 text-sm text-muted">Loading requests…</p> : requestsQ.isError ? (
            <p role="status" className="mt-3 text-sm text-muted">Your request history could not be loaded.</p>
          ) : requestsQ.data?.length ? (
            <div className="mt-3 space-y-2">
              {requestsQ.data.map((request) => (
                <div key={request.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-3">
                  <div>
                    <strong className="text-sm">{request.productName}</strong>
                    <p className="mt-1 text-xs text-muted">Submitted {new Date(request.createdAt).toLocaleDateString("en-IN")}</p>
                  </div>
                  <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{request.status === "NEW" ? "Received" : request.status === "IN_REVIEW" ? "Under review" : request.status === "QUALIFIED" ? "Qualified" : "Closed"}</span>
                </div>
              ))}
            </div>
          ) : <p className="mt-3 text-sm text-muted">No service or quotation requests yet.</p>}
        </section>
      ) : null}
      {(audience === "creator" || audience === "studio") ? (
        <section className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-5" aria-label="Your commercial quotes and orders">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold">Your quotes, invoices &amp; orders</h3>
              <p className="mt-1 text-xs text-muted">Only your account's records from the existing Bridge commercial engine are shown.</p>
            </div>
            <Link to="/deliveries" className="text-sm font-semibold text-accent hover:underline">Delivery status</Link>
          </div>
          {activityQ.isPending ? <p className="mt-3 text-sm text-muted">Loading your commercial activity…</p> : activityQ.isError ? (
            <p role="status" className="mt-3 text-sm text-muted">Your quote and invoice history could not be loaded.</p>
          ) : activityQ.data?.length ? (
            <div className="mt-3 space-y-2">
              {activityQ.data.map((item) => (
                <article key={item.quoteId} className="rounded-xl border border-line bg-white p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <strong className="text-sm">{item.quoteNumber} · {item.titleName}</strong>
                      <p className="mt-1 text-xs text-muted">Quote: {item.quoteStatus.replaceAll("_"," ")}{item.orderStatus ? ` · Order: ${item.orderStatus.replaceAll("_"," ")}` : ""}</p>
                      {item.invoiceNumber ? <p className="mt-1 text-xs text-muted">Invoice {item.invoiceNumber} · {item.invoiceStatus ?? "Issued"}</p> : null}
                    </div>
                    <strong className="text-sm tabular-nums">{formatMoney(item.totalPaise, item.currency)}</strong>
                  </div>
                  {item.expiresAt ? <p className="mt-2 text-[11px] text-muted">Quote expiry: {new Date(item.expiresAt).toLocaleDateString("en-IN")}</p> : null}
                </article>
              ))}
            </div>
          ) : <p className="mt-3 text-sm text-muted">No quotes or service orders have been issued to this account yet.</p>}
        </section>
      ) : null}
      <p className="mt-3 text-xs text-muted">Final tax treatment, scope and payable total are stated in the approved quotation. Payment does not alter rights, Legal, QC or publication decisions.</p>
    </section>
  );
}

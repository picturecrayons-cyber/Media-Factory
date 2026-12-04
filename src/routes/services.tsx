import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { hasPermission } from "@/lib/bridge/rbac";
import { listTitles } from "@/lib/bridge/titles";
import { createServiceQuote } from "@/lib/bridge/service-revenue";

export const Route = createFileRoute("/services")({ component: Services });

const DESTINATION_OPTIONS = [
  { kind: "OTT", name: "Crayons Loop OTT", label: "OTT platform" },
  { kind: "APP", name: "Mobile / TV app", label: "App distribution" },
  { kind: "BUYER", name: "Approved buyer", label: "Secure buyer delivery" },
  { kind: "BROADCASTER", name: "Broadcaster", label: "Broadcast delivery" },
  { kind: "DIGITAL_THEATRICAL", name: "Digital / theatrical", label: "Digital theatrical" },
] as const;

function money(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(paise / 100);
}

function Services() {
  const [titleId, setTitleId] = useState("");
  const [destinations, setDestinations] = useState<string[]>(["OTT"]);
  const titlesQuery = useQuery({ queryKey: ["bridge-service-quote-titles"], queryFn: () => listTitles(), retry: 1 });
  const titles = titlesQuery.data?.titles ?? [];
  const selectedTitle = useMemo(() => titles.find((title) => title.id === titleId), [titles, titleId]);
  const quote = useMutation({
    mutationFn: () => createServiceQuote({
      data: {
        titleId,
        destinations: DESTINATION_OPTIONS.filter((item) => destinations.includes(item.kind)).map(({ kind, name }) => ({ kind, name })),
        subtitleLanguages: [],
        requestedDubbingLanguages: [],
      },
    }),
  });

  return (
    <RequireBridge allow="workspace">{(actor) => {
      const allowed = hasPermission(actor, "service.quote_create");
      return <BridgeShell actor={actor} title="Services & pricing">
        {!allowed ? (
          <section className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="font-semibold">Quote access is restricted</h2>
            <p className="mt-2 text-sm text-muted">Your current Bridge role can view its permitted workspace, but cannot create service quotes.</p>
          </section>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Commercial workspace</p>
              <h2 className="mt-2 font-display text-xl font-semibold">Prepare a service quote</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">Select a title and intended delivery destinations. Bridge calculates the quote only from active, approved Finance rate cards and tax configuration. No payment is collected here.</p>

              <label htmlFor="service-quote-title" className="mt-6 block text-sm font-semibold">Title</label>
              <select id="service-quote-title" name="titleId" value={titleId} onChange={(event) => { setTitleId(event.target.value); quote.reset(); }} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm">
                <option value="">Select a title</option>
                {titles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}
              </select>
              {titlesQuery.isPending ? <p className="mt-2 text-xs text-muted">Loading your eligible titles…</p> : null}
              {titlesQuery.isError ? <p role="alert" className="mt-2 text-xs text-red-500">Could not load titles: {titlesQuery.error.message}</p> : null}

              <fieldset className="mt-6 space-y-3">
                <legend className="text-sm font-semibold">Delivery destinations</legend>
                {DESTINATION_OPTIONS.map((option) => (
                  <label key={option.kind} className="flex items-center gap-3 rounded-xl border border-line px-3 py-3 text-sm">
                    <input type="checkbox" name="destinations" value={option.kind} checked={destinations.includes(option.kind)} onChange={(event) => {
                      setDestinations((current) => event.target.checked ? [...current, option.kind] : current.filter((item) => item !== option.kind));
                      quote.reset();
                    }} />
                    <span>{option.label}</span>
                  </label>
                ))}
              </fieldset>

              <button type="button" disabled={!titleId || destinations.length === 0 || quote.isPending || titlesQuery.isPending} onClick={() => quote.mutate()} className="mt-6 w-full rounded-full bg-fg px-5 py-3 text-sm font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-40">
                {quote.isPending ? "Calculating quote…" : "Generate pricing quote"}
              </button>
              <p className="mt-3 text-xs leading-relaxed text-muted">Creating a quote records a pricing snapshot and audit event. It does not accept the quote, create a payment order, or initiate payment.</p>
              {quote.isError ? <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-500">{quote.error.message}</p> : null}
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Commercial terms</p>
              <h2 className="mt-2 font-display text-xl font-semibold">Transparent pricing</h2>
              <div className="mt-5 space-y-4 text-sm">
                <div className="flex justify-between gap-4 border-b border-line pb-3"><span className="text-muted">Finished film submission</span><strong>₹0</strong></div>
                <div className="flex justify-between gap-4 border-b border-line pb-3"><span className="text-muted">Story / Concept submission</span><strong>Free</strong></div>
                <div className="flex justify-between gap-4 border-b border-line pb-3"><span className="text-muted">Optional assisted service</span><strong>₹999</strong></div>
                <div className="flex justify-between gap-4 border-b border-line pb-3"><span className="text-muted">Film licensing</span><strong className="text-right">Negotiated per-deal commission</strong></div>
              </div>
              <p className="mt-5 text-xs leading-relaxed text-muted">Optional service pricing is shown as the agreed catalogue price. Delivery, mastering, localization and other work is priced from the Finance-approved active rate card; unavailable rates are never guessed.</p>
              {quote.data ? (
                <div className="mt-6 rounded-2xl border border-accent/30 bg-elevated/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div><p className="text-xs uppercase tracking-wider text-muted">Quote {quote.data.quoteNumber}</p><p className="mt-1 font-semibold">Pricing snapshot</p></div>
                    <span className="rounded-full border border-line px-2.5 py-1 text-[10px] font-semibold">{quote.data.status}</span>
                  </div>
                  <div className="mt-4 space-y-2 text-sm">
                    {quote.data.lines.map((line) => <div key={line.serviceCode} className="flex justify-between gap-3"><span className="text-muted">{line.serviceCode} × {line.quantity}</span><strong>{money(line.lineTotalPaise)}</strong></div>)}
                    <div className="border-t border-line pt-3 flex justify-between"><span className="text-muted">Subtotal</span><strong>{money(quote.data.subtotalPaise)}</strong></div>
                    <div className="flex justify-between"><span className="text-muted">Tax</span><strong>{money(quote.data.taxPaise)}</strong></div>
                    <div className="flex justify-between text-base"><span className="font-semibold">Total</span><strong>{money(quote.data.totalPaise)}</strong></div>
                  </div>
                  <p className="mt-4 text-xs text-muted">Quote only · No payment button · No payment order created.</p>
                </div>
              ) : null}
            </section>
          </div>
        )}
      </BridgeShell>;
    }}</RequireBridge>
  );
}

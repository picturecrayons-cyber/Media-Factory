import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { listTitles } from "@/lib/bridge/titles";
import {
  createServiceQuote,
  acceptServiceQuote,
  createServicePaymentOrderFn,
  verifyServicePayment,
} from "@/lib/bridge/service-revenue";

type CheckoutSuccess = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type CheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: CheckoutSuccess) => void;
  theme?: { color?: string };
};
declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => { open: () => void };
  }
}

export const Route = createFileRoute("/services")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: ServicesWorkspace,
});

function ServicesWorkspace() {
  return (
    <RequireBridge allow="workspace">
      {(actor) => (
        <BridgeShell actor={actor} title="Production Services">
          <ServicesBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function ServicesBody() {
  const titles = useQuery({ queryKey: ["bridge-owned-titles"], queryFn: () => listTitles(), retry: 1 });
  const [scriptReady, setScriptReady] = useState(false);
  const [titleId, setTitleId] = useState("");
  const [destinationKind, setDestinationKind] = useState<"OTT" | "APP" | "BUYER" | "BROADCASTER" | "STORE" | "DIGITAL_THEATRICAL">("OTT");
  const [destinationName, setDestinationName] = useState("Crayons Loop");
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof createServiceQuote>> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (window.Razorpay) {
      setScriptReady(true);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>('script[data-razorpay-checkout="true"]');
    if (existing) {
      existing.addEventListener("load", () => setScriptReady(true), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.razorpayCheckout = "true";
    script.onload = () => setScriptReady(true);
    script.onerror = () => setMessage("Razorpay Checkout could not be loaded.");
    document.body.appendChild(script);
  }, []);

  async function generateQuote() {
    setMessage(null);
    setQuote(null);
    if (!titleId || !destinationName.trim()) {
      setMessage("Select a title and enter a destination name.");
      return;
    }
    setBusy(true);
    try {
      const result = await createServiceQuote({
        data: {
          titleId,
          destinations: [{ kind: destinationKind, name: destinationName.trim() }],
          subtitleLanguages: [],
          requestedDubbingLanguages: [],
        },
      });
      setQuote(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Quote generation failed. Check Finance rate-card configuration.");
    } finally {
      setBusy(false);
    }
  }

  async function acceptAndPay() {
    if (!quote || busy) return;
    setMessage(null);
    setBusy(true);
    try {
      if (!scriptReady || !window.Razorpay) throw new Error("Razorpay Checkout is not ready.");
      const accepted = await acceptServiceQuote({ data: { quoteId: quote.quoteId } });
      const payment = await createServicePaymentOrderFn({
        data: { orderId: accepted.orderId, idempotencyKey: "service-" + crypto.randomUUID() },
      });
      const checkout = new window.Razorpay({
        key: payment.keyId,
        amount: payment.amountPaise,
        currency: payment.currency,
        name: "Crayons Bridge",
        description: "Production services · " + quote.quoteNumber,
        order_id: payment.orderId,
        theme: { color: "#087f8c" },
        handler: async (response) => {
          try {
            await verifyServicePayment({
              data: {
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              },
            });
            setMessage("Payment verified. The service invoice and financial ledger have been updated.");
            setQuote(null);
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Payment verification is pending. Do not retry payment; contact support with the Razorpay payment ID.");
          }
        },
      });
      checkout.open();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not start service checkout.");
    } finally {
      setBusy(false);
    }
  }

  if (titles.isPending) return <p className="text-sm text-muted">Loading your titles…</p>;
  if (titles.isError) return <p role="alert" className="text-sm text-accent">Your title list is unavailable. No titles are assumed.</p>;

  return (
    <div className="max-w-4xl space-y-6">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Managed media services</p>
        <h2 className="font-display text-2xl font-semibold">Get a service quote</h2>
        <p className="text-sm text-muted">Choose a title and delivery destination. Bridge detects missing production work and calculates a quote from approved active rate cards.</p>
      </header>

      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
        <label className="block space-y-1 text-sm">
          <span>Production title</span>
          <select value={titleId} onChange={(e) => setTitleId(e.target.value)} className="w-full rounded-lg border border-line bg-bg px-3 py-2">
            <option value="">Select your title</option>
            {titles.data.titles.map((title) => <option key={title.id} value={title.id}>{title.name} · {title.status}</option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span>Delivery type</span>
            <select value={destinationKind} onChange={(e) => setDestinationKind(e.target.value as typeof destinationKind)} className="w-full rounded-lg border border-line bg-bg px-3 py-2">
              <option value="OTT">OTT platform</option>
              <option value="APP">App / web platform</option>
              <option value="BUYER">Film buyer</option>
              <option value="BROADCASTER">Broadcaster</option>
              <option value="STORE">Digital store</option>
              <option value="DIGITAL_THEATRICAL">Digital theatrical</option>
            </select>
          </label>
          <label className="block space-y-1 text-sm">
            <span>Destination name</span>
            <input value={destinationName} onChange={(e) => setDestinationName(e.target.value)} maxLength={160} className="w-full rounded-lg border border-line bg-bg px-3 py-2" placeholder="Destination / buyer name" />
          </label>
        </div>
        <Button type="button" disabled={busy || !titleId} onClick={() => void generateQuote()}>{busy ? "Preparing…" : "Generate service quote"}</Button>
      </section>

      {quote ? (
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="font-semibold">Quote {quote.quoteNumber}</h3><p className="text-xs text-muted">Status: {quote.status} · Currency: INR</p></div>
            <p className="text-xl font-semibold tabular-nums">₹{(quote.totalPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
          </div>
          <div className="grid gap-2 text-sm sm:grid-cols-3">
            <Summary label="Subtotal" value={quote.subtotalPaise} />
            <Summary label="Tax" value={quote.taxPaise} />
            <Summary label="Estimated margin" value={quote.estimatedMarginPaise} />
          </div>
          <div className="space-y-2">
            <h4 className="text-sm font-semibold">Required work</h4>
            {quote.requiredWork.length ? quote.requiredWork.map((work, index) => (
              <div key={work.serviceCode + "-" + index} className="rounded-lg border border-line px-3 py-2 text-sm">
                <div className="font-medium">{work.serviceCode}</div>
                <div className="text-xs text-muted">{work.reason} · Quantity: {work.quantity}</div>
              </div>
            )) : <p className="text-sm text-muted">No additional service work was detected for the selected destination.</p>}
          </div>
          <p className="text-xs text-muted">Accepting creates a payment-pending service order. A paid invoice and ledger entries are created only after server-side Razorpay capture verification.</p>
          <Button type="button" disabled={busy || !scriptReady} onClick={() => void acceptAndPay()}>{busy ? "Opening checkout…" : "Accept quote & continue to payment"}</Button>
        </section>
      ) : null}

      {message ? <p role="status" className="rounded-lg border border-line bg-surface px-4 py-3 text-sm">{message}</p> : null}
    </div>
  );
}

function Summary({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 font-semibold tabular-nums">₹{(value / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p></div>;
}

import React from "react";

export type StreamVistaPayDetails = {
  product: "Crayons Loop" | "Crayons Bridge";
  item: string;
  amountPaise: number;
  currency?: "INR";
  continueLabel?: string;
};

function formatAmount(amountPaise: number) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) {
    throw new Error("Invalid server-authoritative payment amount");
  }
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amountPaise / 100);
}

/**
 * Shared checkout presentation for Crayons Bridge.
 * This component does not create orders, verify payments, or grant entitlements.
 * Callers must continue using the existing authenticated Bridge server functions.
 */
export function StreamVistaPayPanel({
  details,
  busy = false,
  error,
  onContinue,
}: {
  details: StreamVistaPayDetails;
  busy?: boolean;
  error?: string | null;
  onContinue: () => void;
}) {
  return (
    <section
      aria-label="StreamVista Pay checkout"
      className="rounded-2xl border border-line bg-surface p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
            StreamVista
          </p>
          <h2 className="mt-1 text-xl font-semibold">Secure checkout</h2>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">
          Secure payment
        </span>
      </div>
      <div className="mt-5 rounded-xl border border-line bg-elevated p-4">
        <p className="text-xs text-muted">PAYMENT FOR {details.product.toUpperCase()}</p>
        <p className="mt-2 font-semibold">{details.item}</p>
        <p className="mt-3 text-3xl font-semibold tabular-nums">
          {formatAmount(details.amountPaise)}
        </p>
      </div>
      {error ? (
        <p role="alert" className="mt-4 rounded-xl border border-accent px-4 py-3 text-sm">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={onContinue}
        className="mt-5 w-full rounded-full bg-accent px-5 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
      >
        {busy ? "Opening secure checkout…" : details.continueLabel ?? "Continue to payment"}
      </button>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        Payment processing securely provided by Razorpay. Your access or submission credit
        is confirmed only after server-side payment verification.
      </p>
    </section>
  );
}

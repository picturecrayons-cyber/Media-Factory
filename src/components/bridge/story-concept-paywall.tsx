import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  createStoryConceptOrder,
  getStoryConceptAccess,
  verifyStoryConceptPayment,
} from "@/lib/bridge/story-concept-api";

type RzResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type RzInstance = {
  open: () => void;
  on: (event: string, handler: (res: unknown) => void) => void;
};
type RzCtor = new (opts: Record<string, unknown>) => RzInstance;

function loadRazorpay(): Promise<RzCtor> {
  return new Promise((resolve, reject) => {
    const w = window as unknown as { Razorpay?: RzCtor };
    if (w.Razorpay) {
      resolve(w.Razorpay);
      return;
    }
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => {
      const ctor = (window as unknown as { Razorpay?: RzCtor }).Razorpay;
      if (ctor) resolve(ctor);
      else reject(new Error("Razorpay checkout missing"));
    };
    s.onerror = () => reject(new Error("Razorpay checkout failed to load"));
    document.head.appendChild(s);
  });
}

/**
 * Creator paywall for Story / Concept submission. Studio/internal accounts
 * and creators holding a paid credit see the form directly; other creators
 * see the per-submission offer first. The price shown is server-set.
 */
export function StoryConceptPaywall({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [payError, setPayError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  // One idempotency key per page visit: retrying checkout reuses the same
  // order instead of creating duplicates.
  const idempotencyKey = useRef(
    `story-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );

  const accessQ = useQuery({
    queryKey: ["story-concept-access"],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
  });

  const pay = useMutation({
    mutationFn: async () => {
      setPayError(null);
      const created = await createStoryConceptOrder({
        data: { idempotencyKey: idempotencyKey.current },
      });
      if (created.alreadyCaptured) return;
      const Razorpay = await loadRazorpay();
      await new Promise<void>((resolve, reject) => {
        const ck = new Razorpay({
          key: created.keyId,
          amount: created.amountPaise,
          currency: created.currency,
          order_id: created.orderId,
          name: "Crayons Bridge",
          description: "Story / Concept submission",
          modal: {
            ondismiss: () =>
              reject(
                new Error(
                  "Checkout closed before payment completed. No credit was added — you can try again.",
                ),
              ),
          },
          handler: (res: RzResponse) => {
            setVerifying(true);
            void verifyStoryConceptPayment({
              data: {
                orderId: res.razorpay_order_id,
                paymentId: res.razorpay_payment_id,
                signature: res.razorpay_signature,
              },
            })
              .then(() => resolve())
              .catch(reject)
              .finally(() => setVerifying(false));
          },
        });
        ck.on("payment.failed", () => {
          setPayError(
            "Payment failed. No credit was added and you were not charged for a submission — please retry.",
          );
        });
        ck.open();
      });
    },
    onSuccess: () => {
      toast("Payment confirmed — 1 submission credit available");
      void qc.invalidateQueries({ queryKey: ["story-concept-access"] });
    },
    onError: (err) => {
      setPayError(
        err instanceof Error
          ? err.message
          : "Payment did not complete. No credit was added — please retry.",
      );
    },
  });

  if (accessQ.isPending) {
    return <p className="text-sm text-muted">Checking submission access…</p>;
  }
  if (accessQ.isError) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="font-semibold">Could not check submission access</p>
        <p className="mt-1 text-sm text-muted">
          {accessQ.error instanceof Error ? accessQ.error.message : "Please retry."}
        </p>
        <Button type="button" className="mt-4" onClick={() => void accessQ.refetch()}>
          Retry
        </Button>
      </section>
    );
  }

  const access = accessQ.data;

  if (!access.enabled) {
    return (
      <section className="rounded-2xl border border-dashed border-line p-5">
        <p className="font-semibold">Coming soon</p>
        <p className="mt-1 text-sm text-muted">
          Story / Concept submissions are not enabled in this environment. The
          workflow remains unavailable until its feature flag and release
          checks are complete.
        </p>
      </section>
    );
  }

  if (access.mode === "forbidden") {
    return (
      <section className="rounded-2xl border border-dashed border-line p-5">
        <p className="font-semibold">Not available for this account</p>
        <p className="mt-1 text-sm text-muted">
          Story / Concept submission is available to Studio accounts and to
          creator accounts with a paid submission credit.
        </p>
      </section>
    );
  }

  if (access.canSubmit) {
    return (
      <div className="space-y-4">
        {access.mode === "creator_credit" ? (
          <p className="rounded-xl border border-line bg-elevated px-4 py-3 text-sm">
            <strong>
              {access.creditsAvailable} submission credit
              {access.creditsAvailable === 1 ? "" : "s"} available.
            </strong>{" "}
            Submitting this form uses 1 credit. If you leave without
            submitting, your credit stays on your account.
          </p>
        ) : null}
        {children}
      </div>
    );
  }

  // Creator without a credit: the paid offer.
  const busy = pay.isPending || verifying;
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
        For creator accounts
      </p>
      <h2 className="mt-2 font-display text-2xl font-semibold">
        Submit your story / concept for Bridge review
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Studio accounts submit as part of their studio access. Creator
        accounts can submit per story: pay once, get 1 submission credit,
        then complete the submission form. Your credit stays on your account
        until you submit, even if you leave and come back later.
      </p>
      <p className="mt-4 text-3xl font-semibold">
        {access.feeLabel} + GST
        <span className="ml-2 text-sm font-normal text-muted">per submission</span>
      </p>
      {!access.checkoutAvailable ? (
        <p role="status" className="mt-4 rounded-xl border border-line bg-elevated px-4 py-3 text-sm">
          <strong>Checkout temporarily unavailable.</strong>{" "}
          The approved base price is confirmed. Bridge will enable payment only after Finance verifies the applicable GST treatment. No payment will be initiated meanwhile.
        </p>
      ) : null}
      <div className="mt-4 rounded-xl border border-line bg-elevated p-4 text-xs leading-relaxed text-muted">
        The fee covers submission and review consideration by the Bridge
        curation team. It does not guarantee acceptance, production,
        financing, or introduction to buyers. If your concept is not taken
        forward, the submission fee is not refunded for that reason alone.
      </div>
      {payError ? (
        <p role="alert" className="mt-4 rounded-xl border border-accent px-4 py-3 text-sm">
          {payError}
        </p>
      ) : null}
      <Button
        type="button"
        disabled={busy || !access.checkoutAvailable}
        className="mt-5 w-full rounded-full sm:w-auto sm:px-8"
        onClick={() => pay.mutate()}
      >
        {verifying
          ? "Verifying payment…"
          : pay.isPending
            ? "Opening secure checkout…"
            : `Pay ${access.feeLabel} & submit`}
      </Button>
      <p className="mt-3 text-xs text-muted">
        {access.checkoutAvailable
          ? "Secure payment by Razorpay (UPI, cards, netbanking). Your credit is added only after the payment is confirmed."
          : access.taxStatusLabel}
      </p>
    </section>
  );
}

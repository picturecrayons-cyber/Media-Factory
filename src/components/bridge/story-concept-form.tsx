import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createStoryConceptPaymentOrder, verifyStoryConceptPayment } from "@/lib/bridge/story-concept-checkout";

const GENRES = [
  "Drama",
  "Thriller",
  "Comedy",
  "Romance",
  "Action",
  "Documentary",
  "Horror",
  "Family",
  "Crime",
  "Sci-Fi",
  "Period",
  "Other",
];

type RazorpayResult = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type RazorpayCheckout = new (options: {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  handler: (result: RazorpayResult) => void;
  modal?: { ondismiss: () => void };
}) => { open: () => void };

function loadRazorpay(): Promise<RazorpayCheckout> {
  return new Promise((resolve, reject) => {
    const browser = window as unknown as { Razorpay?: RazorpayCheckout };
    if (browser.Razorpay) return resolve(browser.Razorpay);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => browser.Razorpay ? resolve(browser.Razorpay) : reject(new Error("Razorpay checkout could not be loaded."));
    script.onerror = () => reject(new Error("Razorpay checkout could not be loaded."));
    document.head.appendChild(script);
  });
}

const PLATFORMS = [
  "OTT",
  "Theatrical",
  "Broadcast",
  "Festival",
  "International",
  "Investor pitch",
];

export function StoryConceptForm() {
  const navigate = useNavigate();
  const [titleName, setTitleName] = useState("");
  const [logline, setLogline] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [genre, setGenre] = useState<string[]>([]);
  const [targetPlatforms, setTargetPlatforms] = useState<string[]>([]);
  const [estimatedBudgetRange, setEstimatedBudgetRange] = useState("");
  const [treatmentUrl, setTreatmentUrl] = useState("");
  const [screenplayUrl, setScreenplayUrl] = useState("");
  const [checkoutKey, setCheckoutKey] = useState(() => crypto.randomUUID());

  const mut = useMutation({
    mutationFn: async () => {
      const order = await createStoryConceptPaymentOrder({
        data: {
          titleName,
          logline,
          synopsis,
          language,
          genre,
          targetPlatforms,
          estimatedBudgetRange: estimatedBudgetRange || undefined,
          treatmentUrl: treatmentUrl || undefined,
          screenplayUrl: screenplayUrl || undefined,
          idempotencyKey: checkoutKey,
        },
      });
      const Razorpay = await loadRazorpay();
      return await new Promise<string>((resolve, reject) => {
        const checkout = new Razorpay({
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          order_id: order.orderId,
          modal: {
            ondismiss: () => {
              setCheckoutKey(crypto.randomUUID());
              reject(new Error("Checkout closed. No Story / Concept submission was accepted."));
            },
          },
          handler: (result) => {
            void verifyStoryConceptPayment({
              data: {
                orderId: result.razorpay_order_id,
                paymentId: result.razorpay_payment_id,
                signature: result.razorpay_signature,
              },
            }).then((verified) => resolve(verified.titleId)).catch(reject);
          },
        });
        checkout.open();
      });
    },
    onSuccess: (titleId) => {
      toast("Payment verified. Story / Concept submitted for review.");
      void navigate({ to: "/title/$id", params: { id: titleId } });
    },
    onError: (err) =>
      toast(err instanceof Error ? err.message : "Payment or submission could not be completed"),
  });

  function toggle(value: string, list: string[], setList: (v: string[]) => void) {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (logline.trim().length < 10) {
      toast("Logline must be at least 10 characters");
      return;
    }
    if (synopsis.trim().length < 40) {
      toast("Synopsis must be at least 40 characters");
      return;
    }
    mut.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">
        Working title
        <input
          required
          value={titleName}
          onChange={(e) => setTitleName(e.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"
          placeholder="Project title"
        />
      </label>

      <label className="text-sm sm:col-span-2">
        Logline
        <textarea
          required
          rows={2}
          maxLength={500}
          value={logline}
          onChange={(e) => setLogline(e.target.value)}
          className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2"
          placeholder="One or two sentences that sell the concept"
        />
      </label>

      <label className="text-sm sm:col-span-2">
        Synopsis
        <textarea
          required
          rows={5}
          maxLength={8000}
          value={synopsis}
          onChange={(e) => setSynopsis(e.target.value)}
          className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2"
          placeholder="Full story synopsis"
        />
      </label>

      <label className="text-sm">
        Language
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"
        >
          {["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>

      <label className="text-sm">
        Estimated budget range
        <input
          value={estimatedBudgetRange}
          onChange={(e) => setEstimatedBudgetRange(e.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"
          placeholder="e.g. under 1 Cr / 1–3 Cr / 3–10 Cr"
        />
      </label>

      <div className="sm:col-span-2">
        <p className="text-sm font-medium">Genre</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {GENRES.map((g) => (
            <label key={g} className="rounded-full border border-line px-3 py-1.5 text-sm">
              <input
                className="mr-2"
                type="checkbox"
                checked={genre.includes(g)}
                onChange={() => toggle(g, genre, setGenre)}
              />
              {g}
            </label>
          ))}
        </div>
      </div>

      <div className="sm:col-span-2">
        <p className="text-sm font-medium">Target platforms / outcome</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {PLATFORMS.map((p) => (
            <label key={p} className="rounded-full border border-line px-3 py-1.5 text-sm">
              <input
                className="mr-2"
                type="checkbox"
                checked={targetPlatforms.includes(p)}
                onChange={() => toggle(p, targetPlatforms, setTargetPlatforms)}
              />
              {p}
            </label>
          ))}
        </div>
      </div>

      <label className="text-sm sm:col-span-2">
        Treatment URL (optional)
        <input
          type="url"
          value={treatmentUrl}
          onChange={(e) => setTreatmentUrl(e.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"
          placeholder="https://…"
        />
      </label>

      <label className="text-sm sm:col-span-2">
        Screenplay URL (optional)
        <input
          type="url"
          value={screenplayUrl}
          onChange={(e) => setScreenplayUrl(e.target.value)}
          className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"
          placeholder="https://…"
        />
      </label>

      <div className="rounded-xl border border-line bg-elevated p-4 text-sm leading-relaxed sm:col-span-2">
        <p className="font-semibold text-fg">One-time submission fee</p>
        <div className="mt-2 flex justify-between gap-3 text-muted"><span>Submission fee</span><span>₹1,499.00</span></div>
        <div className="flex justify-between gap-3 text-muted"><span>GST (18%)</span><span>₹269.82</span></div>
        <div className="mt-2 flex justify-between gap-3 border-t border-line pt-2 font-semibold text-fg"><span>Total payable</span><span>₹1,768.82</span></div>
        <p className="mt-3 text-xs text-muted">Payment must be captured and verified before the concept enters the review queue. Payment does not guarantee acceptance, a buyer introduction, a licensing deal or publication to Loop.</p>
      </div>

      <div className="sm:col-span-2">
        <Button type="submit" disabled={mut.isPending} className="w-full rounded-full sm:w-auto sm:px-8">
          {mut.isPending ? "Opening secure checkout…" : "Pay ₹1,768.82 & submit"}
        </Button>
      </div>
    </form>
  );
}

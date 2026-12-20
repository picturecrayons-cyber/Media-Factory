import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { remindTitleOwner } from "@/lib/bridge/title-licensing";
import { hierarchy } from "./ia-clarity";

// One-click owner intimation (Abijith, 2026-12-20): film owner-nte turn
// aanel dashboard-il thanne next step + reminder module kaananam —
// clutter alla. One primary click sends in-app notification + email;
// WhatsApp message ready aayi kittum (phone undenkil wa.me, illenkil copy).
export function OwnerReminderModule({ titleId, ownerName }: { titleId: string; ownerName?: string }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof remindTitleOwner>> | null>(null);
  const [copied, setCopied] = useState(false);
  const remind = useMutation({
    mutationFn: () => remindTitleOwner({ data: { titleId } }),
    onSuccess: (r) => { setResult(r); setCopied(false); },
  });
  const copyWhatsApp = async () => {
    if (!result?.whatsappText) return;
    try {
      await navigator.clipboard.writeText(result.whatsappText);
      setCopied(true);
    } catch { setCopied(false); }
  };
  return (
    <section className="space-y-3 rounded-xl border-2 border-accent p-4" aria-label="Remind the owner">
      <div>
        <h3 className="font-semibold">Next step: intimate the owner{ownerName ? ` — ${ownerName}` : ""}</h3>
        <p className="text-sm text-muted">
          One click: Bridge sends the owner an in-app notification + email with the exact
          step and dashboard link. WhatsApp message-um ready aavum.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={hierarchy.primary}
          disabled={remind.isPending}
          onClick={() => remind.mutate()}
        >
          {remind.isPending ? "Sending…" : result?.sent ? "Remind owner again" : "Remind owner — mail + notification"}
        </button>
        {result?.sent && result.whatsappUrl ? (
          <a className={hierarchy.secondary} href={result.whatsappUrl} target="_blank" rel="noreferrer">
            WhatsApp reminder →
          </a>
        ) : null}
        {result?.sent ? (
          <button type="button" className={hierarchy.secondary} onClick={() => void copyWhatsApp()}>
            {copied ? "WhatsApp message copied ✓" : "Copy WhatsApp message"}
          </button>
        ) : null}
      </div>
      {remind.isError ? (
        <p role="alert" className="text-sm text-red-600">
          Reminder failed — refresh cheythu veendum try cheyyuka.
        </p>
      ) : null}
      {result ? (
        result.sent ? (
          <p className="text-sm" aria-live="polite">
            ✓ Owner intimated: in-app notification sent
            {result.emailSent ? " · email sent" : " · email could not be confirmed — please inform the owner directly"}
            {result.whatsappUrl ? " · WhatsApp ready above" : " · no phone on file — copy the WhatsApp message above and send it yourself"}.
            Owner step kazhinjaal ningalkku notification varum.
          </p>
        ) : (
          <p className="text-sm" aria-live="polite">
            Owner-nte side-il pending step onnum illa — reminder venda.
          </p>
        )
      ) : null}
    </section>
  );
}

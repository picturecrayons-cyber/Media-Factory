import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getMyPaidPlan, listPaidPlanUsers, markPaidPlan } from "@/lib/bridge/paid-plans";
import { validateOfflinePayment } from "@/lib/bridge/users-access-safeguards";

const inr = (paise: number) => "₹" + Math.round(paise / 100).toLocaleString("en-IN");

/** Parse a rupee input, tolerating commas/spaces/₹ (e.g. "₹50,000" -> 50000). NaN if empty/invalid. */
const parseRupees = (v: string) => {
  const cleaned = v.replace(/[₹,\s]/g, "");
  return cleaned === "" ? NaN : Number(cleaned);
};

/** Super Admin: mark a user who paid offline (amount + GST + date). */
export function PaidPlanDesk() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["paid-plan-users"], queryFn: () => listPaidPlanUsers() });
  const [email, setEmail] = useState("");
  const [amount, setAmount] = useState("50000");
  const [gst, setGst] = useState("9000");
  const [paidOn, setPaidOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [evidence, setEvidence] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [msg, setMsg] = useState("");
  const amountRupees = parseRupees(amount);
  const gstRupees = gst.trim() === "" ? 0 : parseRupees(gst);
  const amountValid = Number.isFinite(amountRupees) && amountRupees > 0;
  const gstValid = Number.isFinite(gstRupees) && gstRupees >= 0;
  const mutation = useMutation({
    mutationFn: () => {
      if (!amountValid) throw new Error("Enter a valid amount greater than ₹0 (e.g. 50000 or 50,000).");
      if (!gstValid) throw new Error("Enter a valid GST amount (e.g. 9000 or 9,000), or leave it blank for ₹0.");
      const invalid = validateOfflinePayment({ amountRupees, gstRupees, paidOn, paymentReference: reference, evidenceConfirmed: evidence });
      if (invalid) throw new Error(invalid);
      return markPaidPlan({ data: { email, planName: "Bridge paid plan",
        amountRupees, gstRupees, paidOn, note, paymentReference: reference,
        evidenceConfirmed: true, confirmReplace } });
    },
    onSuccess: (r) => { setMsg(`✓ ${r.displayName} marked paid${r.replaced ? " (record replaced)" : ""}. Notification sent to the user.`); setReference(""); setEvidence(false); setConfirmReplace(false);
      qc.invalidateQueries({ queryKey: ["paid-plan-users"] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Failed. Retry."),
  });
  const input = "min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm";
  return (
    <section aria-label="Paid plan marking" className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="font-display text-xl font-semibold">Paid users</h2>
      <p className="mt-1 text-sm text-muted">User offline pay cheythittundel ivide mark cheyyuka — amount, GST, date. Offline payment mathram — Razorpay record alla. Payment reference + evidence check nirbandham; duplicate reference veendum record aavilla.</p>
      {q.data && !q.data.tableReady ? (
        <p role="alert" className="mt-3 rounded-xl border border-line p-3 text-sm">
          First apply <strong>Database Updates → Paid plan marking</strong>, then mark here.
        </p>) : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold">User email<input className={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" /></label>
        <label className="text-xs font-semibold">Paid date<input type="date" className={input} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
        <label className="text-xs font-semibold">Amount ₹<input inputMode="numeric" className={input} value={amount} onChange={(e) => { setAmount(e.target.value); setGst(String(Math.round((parseRupees(e.target.value) || 0) * 0.18))); }} /></label>
        <label className="text-xs font-semibold">GST ₹ (18%)<input inputMode="numeric" className={input} value={gst} onChange={(e) => setGst(e.target.value)} /></label>
        <label className="text-xs font-semibold">Payment reference *<input className={input} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank / UPI / receipt ID" /></label>
        <label className="text-xs font-semibold">Note<input className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bridge dashboard paid" /></label>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={evidence} onChange={(e) => setEvidence(e.target.checked)} /> I checked the payment evidence (bank/UPI/receipt) for this reference.</label>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={confirmReplace} onChange={(e) => setConfirmReplace(e.target.checked)} /> Replace existing paid record (only for a genuine correction / new payment).</label>
      </div>
      {!amountValid ? (
        <p role="alert" className="mt-3 text-sm">Enter a valid amount greater than ₹0 (e.g. 50000 or 50,000).</p>
      ) : !gstValid ? (
        <p role="alert" className="mt-3 text-sm">Enter a valid GST amount (e.g. 9000 or 9,000), or leave it blank for ₹0.</p>
      ) : null}
      <button type="button" disabled={!email || !amountValid || !gstValid || reference.trim().length < 4 || !evidence || mutation.isPending} onClick={() => mutation.mutate()}
        className="mt-4 inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg disabled:opacity-60">
        {mutation.isPending ? "Marking…" : "Mark paid ✓"}
      </button>
      {msg ? <p role="status" className="mt-3 text-sm">{msg}</p> : null}
      <ul className="mt-4 space-y-2">
        {(q.data?.users ?? []).filter((u) => u.planName).map((u) => (
          <li key={u.userId} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-sm">
            <strong>{u.displayName}</strong><span className="text-muted">{u.email}</span>
            <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-fg">PAID ✓</span>
            <span>{inr(u.amountPaise ?? 0)} + GST {inr(u.gstPaise ?? 0)} · {u.paidOn} · {u.paymentSource ?? "offline"}{u.paymentReference ? ` · Ref ${u.paymentReference}` : " · Ref not recorded (old record)"}</span>
          </li>))}
      </ul>
    </section>
  );
}

/** User-facing paid badge (creator/studio dashboard). Renders nothing if unpaid. */
export function MyPaidPlanBadge() {
  const q = useQuery({ queryKey: ["my-paid-plan"], queryFn: () => getMyPaidPlan() });
  if (!q.data?.paid) return null;
  const p = q.data.paid;
  return (
    <p className="mb-4 inline-flex flex-wrap items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold">
      <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-fg">PAID ✓</span>
      {p.planName} · {inr(p.amountPaise)} + GST {inr(p.gstPaise)} · {p.paidOn}
    </p>
  );
}

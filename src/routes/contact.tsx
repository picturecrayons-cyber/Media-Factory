import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { submitBusinessEnquiry } from "@/lib/bridge/business-enquiries";

export const Route = createFileRoute("/contact")({ component: Contact });

const CATEGORIES = [
  ["PRODUCER", "Producer / Rights Holder"],
  ["STUDIO", "Studio / Production Company"],
  ["BUYER", "Buyer"],
  ["DISTRIBUTOR", "Distributor"],
  ["OTHER", "Other"],
] as const;

function Contact() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await submitBusinessEnquiry({ data: {
        category: String(form.get("category")) as "PRODUCER" | "STUDIO" | "BUYER" | "DISTRIBUTOR" | "OTHER",
        contactName: String(form.get("contactName") ?? ""),
        email: String(form.get("email") ?? ""),
        companyName: String(form.get("companyName") ?? ""),
        phone: String(form.get("phone") ?? ""),
        country: String(form.get("country") ?? "India"),
        message: String(form.get("message") ?? ""),
        website: String(form.get("website") ?? ""),
      }});
      setMessage(result.message);
      formElement.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enquiry could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-white p-6 text-fg">
      <section className="mx-auto w-full max-w-3xl rounded-3xl border border-line bg-surface p-8 sm:p-10">
        <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
        <p className="mt-8 text-xs font-semibold uppercase tracking-[0.18em] text-accent">StreamVista OPC Pvt Ltd</p>
        <h1 className="mt-3 font-display text-4xl font-semibold">Business Enquiry</h1>
        <p className="mt-3 text-sm leading-7 text-muted">
          Contact the Crayons Bridge Business Development team about production, rights, licensing, buying or distribution.
        </p>
        <form onSubmit={onSubmit} className="mt-8 grid gap-5">
          <label className="grid gap-2 text-sm font-medium">Enquiry category
            <select name="category" required className="rounded-xl border border-line bg-elevated px-4 py-3">
              {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="grid gap-2 text-sm font-medium">Contact name
              <input name="contactName" required minLength={2} maxLength={160} autoComplete="name" className="rounded-xl border border-line bg-elevated px-4 py-3" />
            </label>
            <label className="grid gap-2 text-sm font-medium">Email
              <input name="email" type="email" required maxLength={320} autoComplete="email" className="rounded-xl border border-line bg-elevated px-4 py-3" />
            </label>
            <label className="grid gap-2 text-sm font-medium">Company / Organisation
              <input name="companyName" maxLength={200} autoComplete="organization" className="rounded-xl border border-line bg-elevated px-4 py-3" />
            </label>
            <label className="grid gap-2 text-sm font-medium">Phone (optional)
              <input name="phone" maxLength={40} autoComplete="tel" className="rounded-xl border border-line bg-elevated px-4 py-3" />
            </label>
          </div>
          <label className="grid gap-2 text-sm font-medium">Country
            <input name="country" defaultValue="India" required maxLength={100} autoComplete="country-name" className="rounded-xl border border-line bg-elevated px-4 py-3" />
          </label>
          <label className="grid gap-2 text-sm font-medium">How can Bridge help?
            <textarea name="message" required minLength={20} maxLength={5000} rows={5} className="rounded-xl border border-line bg-elevated px-4 py-3" />
          </label>
          <label aria-hidden="true" className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">
            Website <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
          {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
          {message ? <p role="status" className="text-sm text-green-700">{message}</p> : null}
          <button type="submit" disabled={busy} className="rounded-full bg-accent px-6 py-3 text-sm font-semibold text-[#041018] disabled:opacity-50">
            {busy ? "Submitting…" : "Submit business enquiry"}
          </button>
          <p className="text-xs leading-5 text-muted">Your details will be used by the Crayons Bridge team to respond to this enquiry.</p>
        </form>
      </section>
    </main>
  );
}

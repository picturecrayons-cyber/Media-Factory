import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/bridge/shell";
import { submitBusinessEnquiry } from "@/lib/bridge/business-enquiries";

export const Route = createFileRoute("/contact")({
  validateSearch: (search: Record<string, unknown>): { intent?: "investor" } => ({
    intent: search.intent === "investor" ? "investor" : undefined,
  }),
  head: () => ({ meta: [
    { title: "Contact Crayons Bridge | Business Enquiries" },
    { name: "description", content: "Send a film submission, buyer access, licensing, media services or storage enquiry to Crayons Bridge." },
  ] }),
  component: Contact,
});

const ENQUIRY_TYPES = [
  ["FILM_SUBMISSION", "Film submission"], ["BUYER_ACCESS", "Buyer access"],
  ["FILM_LICENSING", "Film licensing"], ["MEDIA_SERVICES", "Media services"],
  ["MEDIA_STORAGE", "Media storage"], ["DISTRIBUTION_PARTNERSHIP", "Distribution partnership"],
  ["INVESTOR_ACCESS", "Investor access request"], ["OTHER", "Other business enquiry"],
] as const;
const ACCOUNT_TYPES = [
  ["PRODUCER", "Film owner / Producer"], ["STUDIO", "Production studio"],
  ["BUYER", "OTT / Content buyer"], ["DISTRIBUTOR", "Distributor"], ["INVESTOR", "Investor"], ["OTHER", "Other"],
] as const;
type ContactForm = {
  category: "PRODUCER" | "STUDIO" | "BUYER" | "DISTRIBUTOR" | "INVESTOR" | "OTHER";
  enquiryType: "FILM_SUBMISSION" | "BUYER_ACCESS" | "FILM_LICENSING" | "MEDIA_SERVICES" | "MEDIA_STORAGE" | "DISTRIBUTION_PARTNERSHIP" | "INVESTOR_ACCESS" | "OTHER";
  contactName: string; email: string; companyName: string; phone: string;
  country: string; message: string; website: string;
};

function Contact() {
  const search = Route.useSearch();
  const [form, setForm] = useState<ContactForm>({
    category: search.intent === "investor" ? "INVESTOR" : "PRODUCER",
    enquiryType: search.intent === "investor" ? "INVESTOR_ACCESS" : "FILM_SUBMISSION",
    contactName: "",
    email: "", companyName: "", phone: "", country: "India", message: "", website: "",
  });
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null); setSuccess(false);
    try {
      await submitBusinessEnquiry({ data: form });
      setSuccess(true);
      setForm((current) => ({ ...current, contactName: "", email: "", companyName: "", phone: "", message: "", website: "" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The enquiry could not be saved. Please try again.");
    } finally { setBusy(false); }
  }
  function update<K extends keyof ContactForm>(key: K, value: ContactForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  function updateCategory(category: ContactForm["category"]) {
    setForm((current) => ({
      ...current,
      category,
      enquiryType: category === "INVESTOR"
        ? "INVESTOR_ACCESS"
        : current.enquiryType === "INVESTOR_ACCESS" ? "OTHER" : current.enquiryType,
    }));
  }

  return (
    <main className="min-h-screen bg-white p-5 text-fg sm:p-8">
      <section className="mx-auto w-full max-w-3xl rounded-3xl border border-line bg-surface p-6 sm:p-10">
        <div className="flex items-center justify-between gap-4"><BrandMark /><Link to="/" className="text-sm font-semibold text-accent">← Home</Link></div>
        <p className="mt-8 text-xs font-semibold uppercase tracking-[0.18em] text-accent">StreamVista OPC Pvt Ltd</p>
        <h1 className="mt-3 font-display text-4xl font-semibold">Talk to Crayons Bridge</h1>
        <p className="mt-3 max-w-xl text-sm leading-7 text-muted">Send a business enquiry to the Bridge team. The enquiry is saved for authorised Admin review; this form does not approve film rights, licensing or publication.</p>
        {form.category === "INVESTOR" || form.enquiryType === "INVESTOR_ACCESS" ? (
          <p className="mt-4 rounded-xl border border-line bg-white p-4 text-sm leading-6 text-muted">
            Investor Access is an access request only. It does not submit a film or project-funding proposal, create an investment commitment, or complete an investment. Any participation is subject to eligibility, authorised review, a separately verified agreement and payment. Investor access is limited to authorised opportunities and the investor's own records.
          </p>
        ) : null}
        <form onSubmit={(event) => void onSubmit(event)} className="mt-8 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">I am a
              <select required value={form.category} onChange={(e) => updateCategory(e.target.value as ContactForm["category"])} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3">
                {ACCOUNT_TYPES.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Enquiry type
              <select required value={form.enquiryType} onChange={(e) => update("enquiryType", e.target.value as ContactForm["enquiryType"])} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3">
                {ENQUIRY_TYPES.filter(([value]) => form.category === "INVESTOR" ? value === "INVESTOR_ACCESS" || value === "OTHER" : value !== "INVESTOR_ACCESS").map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Name
              <input required minLength={2} maxLength={120} autoComplete="name" value={form.contactName} onChange={(e) => update("contactName", e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3" />
            </label>
            <label className="block text-sm font-medium">Business email
              <input required type="email" maxLength={254} autoComplete="email" value={form.email} onChange={(e) => update("email", e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3" />
            </label>
            <label className="block text-sm font-medium">Company / Organisation
              <input maxLength={160} autoComplete="organization" value={form.companyName} onChange={(e) => update("companyName", e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3" />
            </label>
            <label className="block text-sm font-medium">Phone (optional)
              <input maxLength={40} autoComplete="tel" value={form.phone} onChange={(e) => update("phone", e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3" />
            </label>
            <label className="block text-sm font-medium sm:col-span-2">Country
              <input required maxLength={80} autoComplete="country-name" value={form.country} onChange={(e) => update("country", e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3" />
            </label>
            <label className="block text-sm font-medium sm:col-span-2">How can we help?
              <textarea required minLength={20} maxLength={3000} rows={5} value={form.message} onChange={(e) => update("message", e.target.value)} className="mt-2 w-full rounded-xl border border-line-strong bg-white px-3 py-3" placeholder={form.category === "INVESTOR" || form.enquiryType === "INVESTOR_ACCESS" ? "Briefly describe your organisation, investment interests and the type of authorised opportunity you would like access to. Do not submit a project funding proposal or confidential financial documents here." : "Share the title or project, required service, target platform, territory or other relevant details."} />
            </label>
          </div>
          <label aria-hidden="true" className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">Leave this field empty
            <input tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => update("website", e.target.value)} />
          </label>
          {success ? <p role="status" className="rounded-xl border border-line bg-white p-4 text-sm">{form.category === "INVESTOR" ? "Your Investor Access request has been saved for authorised review. This is not an investment commitment or approval." : "Your enquiry has been saved. The Bridge team can review it in the Admin Enquiries desk."}</p> : null}
          {error ? <p role="alert" className="rounded-xl border border-line p-4 text-sm text-accent">{error}</p> : null}
          <div className="flex flex-wrap items-center gap-4"><Button type="submit" disabled={busy}>{busy ? "Submitting…" : "Submit enquiry"}</Button><span className="text-xs text-muted">Your details are visible only to authorised Bridge staff.</span></div>
        </form>
      </section>
    </main>
  );
}

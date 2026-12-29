import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { PublicShell } from "@/components/bridge/public-catalogue";
import { submitBusinessEnquiry } from "@/lib/bridge/business-enquiries";
import { getOwnFormPrefill } from "@/lib/bridge/form-prefill-api";
import { applyFormPrefill, hasPrefillValues, type FormPrefill } from "@/lib/bridge/form-prefill";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { resolveContactContext } from "@/lib/bridge/contact-context";

export const Route = createFileRoute("/contact")({
  validateSearch: (search: Record<string, unknown>): { service?: string; product?: string; audience?: string; film?: string } => ({
    service: typeof search.service === "string" ? search.service.slice(0, 40) : undefined,
    product: typeof search.product === "string" ? search.product.slice(0, 60) : undefined,
    audience: typeof search.audience === "string" ? search.audience.slice(0, 20) : undefined,
    film: typeof search.film === "string" ? search.film.slice(0, 120) : undefined,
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
  ["MEDIA_STORAGE", "Cloud / media storage"], ["DISTRIBUTION_PARTNERSHIP", "Distribution partnership"],
  ["OTHER", "Other business enquiry"],
] as const;
const ACCOUNT_TYPES = [
  ["PRODUCER", "Film owner / Producer"], ["STUDIO", "Production studio"],
  ["BUYER", "OTT / Content buyer"], ["DISTRIBUTOR", "Distributor"], ["OTHER", "Other"],
] as const;
type ContactForm = {
  category: "PRODUCER" | "STUDIO" | "BUYER" | "DISTRIBUTOR" | "OTHER";
  productCode: string | null;
  enquiryType: "FILM_SUBMISSION" | "BUYER_ACCESS" | "FILM_LICENSING" | "MEDIA_SERVICES" | "MEDIA_STORAGE" | "DISTRIBUTION_PARTNERSHIP" | "OTHER";
  contactName: string; email: string; companyName: string; phone: string;
  country: string; message: string; website: string;
};

function Contact() {
  const search = Route.useSearch();
  const context = resolveContactContext(search);
  const [form, setForm] = useState<ContactForm>({
    // Neutral generic defaults: an unscoped visitor is not assumed to
    // be a producer submitting a film.
    category: context?.category ?? "OTHER",
    productCode: context?.productCode ?? null,
    enquiryType: context?.enquiryType ?? "OTHER",
    contactName: "",
    email: "", companyName: "", phone: "", country: "India",
    message: context?.message ?? "", website: "",
  });
  const [busy, setBusy] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  const categoryTouched = useRef(Boolean(context));
  const prefilledFor = useRef<string | null>(null);
  const { user } = useCurrentUserState();

  // Signed-in users never re-type what Bridge knows: prefill name/email
  // instantly from the session, then organisation/phone/category from the
  // account profile. Only empty fields are filled, everything stays
  // editable, and guests simply see the empty form.
  useEffect(() => {
    if (!user || prefilledFor.current === user.id) return;
    prefilledFor.current = user.id;
    const instant: FormPrefill = {
      contactName: user.displayName ?? "",
      email: user.primaryEmail ?? "",
      companyName: "",
      phone: "",
      category: null,
    };
    if (hasPrefillValues(instant)) {
      setForm((current) => applyFormPrefill(current, instant));
      setPrefilled(true);
    }
    const requestedFor = user.id;
    void getOwnFormPrefill()
      .then(({ prefill }) => {
        // A same-user auth event re-runs this effect (early return above)
        // and must not cancel this response; only drop it if a different
        // user has since become the prefill target.
        if (prefilledFor.current !== requestedFor || !hasPrefillValues(prefill)) return;
        setForm((current) => {
          const next = applyFormPrefill(current, prefill);
          if (prefill?.category && !categoryTouched.current) next.category = prefill.category;
          return next;
        });
        setPrefilled(true);
      })
      .catch(() => undefined);
  }, [user]);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null); setSuccess(false);
    try {
      await submitBusinessEnquiry({ data: form });
      setSuccess(true);
      // Keep the (prefilled) identity for a follow-up enquiry; clear only
      // the message. Guests can still edit/clear every field manually.
      setForm((current) => ({ ...current, message: "", website: "" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The enquiry could not be saved. Please try again.");
    } finally { setBusy(false); }
  }
  function update<K extends keyof ContactForm>(key: K, value: ContactForm[K]) {
    if (key === "category") categoryTouched.current = true;
    setForm((current) => ({ ...current, [key]: value }));
  }

  return (
    <PublicShell bare>
      <section className="mx-auto my-8 w-full max-w-3xl rounded-3xl border border-line bg-surface p-6 sm:my-12 sm:p-10">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">StreamVista OPC Pvt Ltd</p>
        <h1 className="mt-3 font-display text-4xl font-semibold">Talk to Crayons Bridge</h1>
        <p className="mt-3 max-w-xl text-sm leading-7 text-muted">Send an enquiry to the Bridge team. We will respond to you directly.</p>
        {context ? <p role="status" className="mt-6 rounded-xl border border-line bg-white p-3 text-xs text-muted">Enquiry for: <strong>{context.label}</strong> — details below are prefilled, edit anything before sending.</p> : null}
        {prefilled ? <p role="status" className="mt-6 rounded-xl border border-line bg-white p-3 text-xs text-muted">Prefilled from your signed-in account — edit anything that should be different for this enquiry.</p> : null}
        <form onSubmit={(event) => void onSubmit(event)} className="mt-8 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {/* When the visitor already chose a scoped next step, the
                category/type selects only repeat that choice — hide
                them and keep the scoped values in the submission. */}
            {context ? null : (<>
            <label className="block text-sm font-medium">I am a
              <select required value={form.category} onChange={(e) => update("category", e.target.value as ContactForm["category"])} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3">
                {ACCOUNT_TYPES.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Enquiry type
              <select required value={form.enquiryType} onChange={(e) => update("enquiryType", e.target.value as ContactForm["enquiryType"])} className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-white px-3">
                {ENQUIRY_TYPES.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            </>)}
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
              <textarea required minLength={20} maxLength={3000} rows={5} value={form.message} onChange={(e) => update("message", e.target.value)} className="mt-2 w-full rounded-xl border border-line-strong bg-white px-3 py-3" placeholder="Share the title or project, required service, target platform, territory or other relevant details." />
            </label>
          </div>
          <label aria-hidden="true" className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">Leave this field empty
            <input tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => update("website", e.target.value)} />
          </label>
          {success ? <p role="status" className="rounded-xl border border-line bg-white p-4 text-sm">Thank you — your enquiry is with the Bridge team. We will reply to your business email with the next step. No payment is taken for an enquiry.</p> : null}
          {error ? <p role="alert" className="rounded-xl border border-line p-4 text-sm text-accent">{error}</p> : null}
          <div className="flex flex-wrap items-center gap-4"><Button type="submit" disabled={busy}>{busy ? "Submitting…" : "Submit enquiry"}</Button><span className="text-xs text-muted">Your details are visible only to authorised Bridge staff.</span></div>
        </form>
      </section>
    </PublicShell>
  );
}

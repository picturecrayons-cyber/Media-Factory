import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/contact")({ component: Contact });

const CONTACT_EMAIL = "abijithasokan@crayonspictures.com";

const ENQUIRY_TYPES = [
  ["Film submission", "Submitting a film or series for review"],
  ["Buyer access", "OTT, broadcaster or content acquisition access"],
  ["Film licensing", "Licensing rights, territories, languages or commercial terms"],
  ["Media services", "Ingest, QC, mastering, subtitles, dubbing or delivery"],
  ["Media storage", "Master, proxy, recovery or archive storage"],
  ["Distribution partnership", "Platform, broadcaster or distribution partnership"],
  ["Other business enquiry", "Other Crayons Bridge business enquiries"],
];

function Contact() {
  return (
    <main className="min-h-screen bg-white p-6 text-fg">
      <section className="mx-auto w-full max-w-3xl rounded-3xl border border-line bg-surface p-8 sm:p-10">
        <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
        <p className="mt-8 text-xs font-semibold uppercase tracking-[0.18em] text-accent">StreamVista OPC Pvt Ltd</p>
        <h1 className="mt-3 font-display text-4xl font-semibold">Talk to Crayons Bridge</h1>
        <p className="mt-3 max-w-xl text-sm leading-7 text-muted">Choose the enquiry that best describes what you need. Your email application will open with a clear subject so the team can route your request.</p>
        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {ENQUIRY_TYPES.map(([title, description]) => (
            <a key={title} href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Crayons Bridge — ${title}`)}&body=${encodeURIComponent(`Hello Crayons Bridge Team,\n\nI would like to enquire about: ${title}.\n\nBrief details:\n\nName / Company:\nFilm / Project (if applicable):\nTerritory / Language (if applicable):\nTarget platform / service (if applicable):\nContact number:\n\nThank you.`)}`} className="rounded-xl border border-line bg-white p-5 transition hover:border-accent">
              <h2 className="font-semibold">{title}</h2><p className="mt-2 text-sm leading-6 text-muted">{description}</p><span className="mt-4 inline-flex text-sm font-semibold text-accent">Start enquiry →</span>
            </a>
          ))}
        </div>
        <div className="mt-8 rounded-2xl bg-elevated p-5"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Contact email</p><a href={`mailto:${CONTACT_EMAIL}?subject=Crayons%20Bridge%20Enquiry`} className="mt-2 inline-flex break-all font-semibold text-accent underline">{CONTACT_EMAIL}</a><p className="mt-2 text-xs leading-5 text-muted">This page opens an email draft; it does not submit or store an enquiry in Bridge.</p></div>
      </section>
    </main>
  );
}

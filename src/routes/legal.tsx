import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/legal")({ component: LegalCentre });

const POLICIES = [
  { to: "/terms", title: "Terms of Use", description: "Rules for account access, content submissions, licensing, transactions and use of the service." },
  { to: "/privacy", title: "Privacy Policy", description: "How account, workspace, title, rights, transaction and security information is handled." },
  { to: "/rights", title: "Rights & Content Declaration", description: "Submitter authority, supporting evidence and the distinction between submission and ownership approval." },
  { to: "/copyright", title: "Copyright & Infringement Reporting", description: "How to report material that may infringe copyright or other protected rights." },
  { to: "/refund", title: "Refund & Cancellation", description: "Refund approach for paid services and transaction-specific terms." },
  { to: "/cookies", title: "Cookie & Storage Notice", description: "Browser storage, session technologies and analytics disclosure; pending technical/legal reconciliation." },
];

function LegalCentre() {
  return (
    <main className="min-h-screen bg-white px-5 py-10 text-fg sm:px-6 sm:py-14">
      <section className="mx-auto max-w-4xl space-y-8 rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-10">
        <header className="space-y-3">
          <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">StreamVista OPC Pvt Ltd.</p>
          <h1 className="font-display text-3xl font-semibold sm:text-4xl">Legal Centre</h1>
          <p className="max-w-3xl text-sm leading-7 text-muted">Review the terms, privacy information, rights declarations and service policies that apply to Crayons Bridge. Some policy pages are implementation drafts and must receive legal and operational approval before being treated as final.</p>
        </header>
        <div className="grid gap-3 sm:grid-cols-2">
          {POLICIES.map((policy) => (
            <Link key={policy.to} to={policy.to as any} className="rounded-2xl border border-line bg-elevated p-5 transition hover:border-accent">
              <h2 className="font-semibold text-fg">{policy.title}</h2>
              <p className="mt-2 text-sm leading-6 text-muted">{policy.description}</p>
              <span className="mt-4 inline-flex text-xs font-semibold text-accent">Read policy →</span>
            </Link>
          ))}
        </div>
        <div className="border-t border-line pt-5 text-sm text-muted">
          Questions about a policy? <Link to="/contact" className="font-semibold text-accent underline">Contact Crayons Bridge</Link>.
        </div>
      </section>
    </main>
  );
}

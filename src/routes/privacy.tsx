import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({ component: Privacy });

function Privacy() {
  return (
    <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6">
      <article className="mx-auto max-w-3xl space-y-6 rounded-3xl border border-line bg-surface p-7 sm:p-10">
        <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">StreamVista OPC Pvt Ltd.</p>
          <h1 className="mt-2 font-display text-4xl font-semibold">Privacy Policy</h1>
          <p className="mt-3 text-sm leading-7 text-muted">Crayons Bridge uses account, workspace, title, rights, licensing, delivery, billing, and security information to provide and protect the service.</p>
          <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-4 text-sm text-amber-900"><strong>Publication gate — legal review pending.</strong><p className="mt-1">This operational draft must be verified against actual data flows, service providers, retention periods and applicable Indian data-protection law before final publication.</p></div>
        </div>
        <section className="space-y-3 text-sm leading-7 text-muted">
          <p>Depending on the features used, information may include account identifiers and contact details, organization and workspace membership, title metadata, rights and licence records, asset metadata, delivery and QC activity, billing references, support correspondence, security events, and audit records.</p>
          <p>We use this information to authenticate accounts, provide workspace features, manage rights and authorized delivery, protect confidential assets, verify commercial events, investigate misuse, provide support and meet legal obligations.</p>
          <p>Access to operational data is restricted according to server-enforced account, organization, title and reviewer permissions. Legal evidence, signed agreements, internal Legal notes, QC reviewer findings and approval controls are restricted to Internal Admin or specifically authorized reviewers. Public pages do not expose private workspace material.</p>
          <p>Information may be processed by hosting, storage, payment, analytics, communication and security providers needed to operate the service. The final published notice must identify the actual providers, purposes, applicable safeguards and retention schedule after a verified data inventory.</p>
          <p>We retain records only for as long as reasonably needed for service delivery, security, contractual administration, dispute handling and legal/accounting obligations. The final retention schedule and request-handling process require operational and legal verification.</p>
          <p>For privacy questions or requests, use the <a href="/contact" className="font-semibold text-accent underline">Contact page</a> to request privacy assistance. Please do not include passwords, payment credentials, film masters or unrelated sensitive information in a message. Requests may require identity verification and may be subject to lawful retention exceptions.</p>
        </section>
        <p className="border-t border-line pt-5 text-xs text-muted">Last updated: 3 December 2026.</p>
      </article>
    </main>
  );
}

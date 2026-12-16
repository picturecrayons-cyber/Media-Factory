import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy | Crayons Bridge" },
      { name: "description", content: "How StreamVista OPC Pvt Ltd processes account, film, rights, payment and media-workflow information on Crayons Bridge." },
    ],
  }),
  component: Privacy,
});

function Privacy() {
  return (
    <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6">
      <article className="mx-auto max-w-3xl space-y-7 rounded-3xl border border-line bg-surface p-7 sm:p-10">
        <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
        <header>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">StreamVista OPC Pvt Ltd. · Crayons Bridge</p>
          <h1 className="mt-2 font-display text-4xl font-semibold">Privacy Policy</h1>
          <p className="mt-3 text-sm leading-7 text-muted">
            This Policy explains how StreamVista OPC Pvt Ltd. processes personal and business information when you use Crayons Bridge, its Creator, Studio and Buyer workspaces, and related media services.
          </p>
          <p className="mt-2 text-xs text-muted">Last updated: 16 December 2026</p>
        </header>

        <section className="space-y-5 text-sm leading-7 text-muted">
          <div>
            <h2 className="font-semibold text-fg">1. Information we process</h2>
            <p>Depending on the features you use, we may process account and contact details; organisation and team information; login, verification and security records; title metadata, credits and production information; uploaded media, scripts, artwork and supporting documents; ownership, rights and licensing evidence; buyer enquiries and workspace communications; service requests; payment references, order status and transaction records; and technical logs needed to operate and protect the service.</p>
            <p>Payment card, banking and authentication details are handled by the relevant payment provider where its hosted checkout is used. Crayons Bridge processes payment identifiers and verification results needed to reconcile the transaction; do not send payment passwords, card security codes or account credentials to us.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">2. Why we use this information</h2>
            <p>We use information to create and secure accounts; provide role-based workspaces; receive and organise titles and media; perform upload, storage, quality-control and delivery workflows; record rights and licensing review; respond to buyer and business enquiries; process and reconcile payments where enabled; provide support; prevent fraud, misuse and unauthorised access; maintain audit trails; and meet legal obligations or resolve disputes.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">3. Private content and access controls</h2>
            <p>Private title records, uploaded files, rights evidence and submission documents are intended to be available only to authorised account members and personnel whose assigned duties require access. Access depends on account role, organisation membership, workflow permissions and the applicable service configuration. A public listing or authorised delivery is handled separately from private workspace storage.</p>
            <p>Submitting a title or document does not itself make it public, transfer ownership or grant a licence. We use access controls, private storage workflows and audit records, but no internet service can guarantee absolute security.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">4. Service providers</h2>
            <p>To operate the platform, we may use infrastructure and service providers for application hosting, database and authentication services, private object storage, payment processing, email delivery, security and diagnostics. Depending on the workflow, these may include Vercel, Supabase, Oracle Cloud Infrastructure, Razorpay and the configured transactional email provider. Providers process information under their own terms and applicable contractual and legal obligations.</p>
            <p>We do not publish private workspace files through public object URLs as part of the intended private-upload workflow. External services may process technical data in the regions where they operate. The precise provider, region and retention settings can vary by service configuration.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">5. Sharing and disclosure</h2>
            <p>We may share information with authorised members of your organisation, counterparties you choose to engage with in a licensing or service workflow, service providers acting on our instructions, and authorities or other parties where disclosure is required by law or reasonably necessary to protect rights, safety, security or the service. We do not treat a private title submission as permission to disclose it to buyers or publish it.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">6. Retention</h2>
            <p>We retain information for as long as reasonably necessary to provide the service, maintain account and transaction records, preserve rights and workflow evidence, meet legal and accounting requirements, enforce agreements, resolve disputes and protect the platform. Retention periods depend on the type of information, the service used and applicable obligations. Some audit, payment or legal records may need to be retained after an account stops using the service.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">7. Your choices and requests</h2>
            <p>You may request access to, correction of or deletion of personal information, subject to identity verification, legal requirements, contractual obligations, rights held by other people and records that must be retained. You may also contact us with questions about how your information is used. We may need further details to identify the relevant account or record. Do not include passwords, private keys, payment credentials or unnecessary sensitive documents in a request.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">8. Cookies and technical data</h2>
            <p>The platform may use essential cookies or similar technologies to maintain sessions, protect accounts, remember security preferences and support application functionality. Server and diagnostic logs may record technical details such as request time, browser information, IP address, error events and security signals. These records are used for operation, troubleshooting and abuse prevention.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">9. Children</h2>
            <p>Crayons Bridge is a business and professional media workflow service and is not designed for independent use by children. If you believe a child has provided personal information without appropriate authorisation, contact us so the request can be reviewed.</p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">10. Changes and contact</h2>
            <p>We may revise this Policy when the service, providers or legal requirements change. The updated date on this page identifies the latest published revision. For privacy questions or requests, use the <Link to="/contact" className="font-semibold text-accent underline">Crayons Bridge Contact page</Link>. We will verify the request and respond in accordance with applicable requirements.</p>
          </div>
        </section>

        <footer className="border-t border-line pt-5 text-xs leading-6 text-muted">
          <p><strong className="text-fg">Data controller / service operator:</strong> StreamVista OPC Pvt Ltd.</p>
          <p>This published summary should be read together with applicable service agreements and any specific notices shown when you use a feature.</p>
        </footer>
      </article>
    </main>
  );
}

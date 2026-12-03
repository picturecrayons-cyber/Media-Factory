import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/copyright-takedown")({
  component: CopyrightTakedown,
});

const CONTACT_EMAIL = "abijithasokan@crayonspictures.com";

const EMAIL_SUBJECT = encodeURIComponent(
  "Copyright & Takedown Notice — Crayons Bridge",
);

function CopyrightTakedown() {
  return (
    <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6">
      <article className="mx-auto max-w-3xl space-y-7 rounded-3xl border border-line bg-surface p-7 sm:p-10">
        <Link to="/" className="text-sm font-semibold text-accent">
          ← Crayons Bridge
        </Link>

        <header>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            StreamVista OPC Pvt Ltd. · Crayons Bridge
          </p>
          <h1 className="mt-2 font-display text-4xl font-semibold">
            Copyright &amp; Takedown
          </h1>
          <p className="mt-3 text-sm leading-7 text-muted">
            This page explains how to notify Crayons Bridge about content that
            you believe infringes copyright or other intellectual property
            rights, and how an affected uploader may respond.
          </p>
        </header>

        <section className="space-y-3 text-sm leading-7 text-muted">
          <h2 className="font-semibold text-fg">1. Submit a copyright complaint</h2>
          <p>
            If you are a rights holder or an authorized representative, email
            the contact below with the information requested in this notice.
            Please identify the specific Crayons Bridge page, title, asset, or
            other material at issue. A complete and specific notice helps us
            assess the request.
          </p>
          <div className="rounded-2xl border border-line bg-elevated p-5">
            <p className="font-semibold text-fg">Copyright notice contact</p>
            <a
              href={`mailto:${CONTACT_EMAIL}?subject=${EMAIL_SUBJECT}`}
              className="mt-2 inline-flex break-all font-semibold text-accent underline"
            >
              {CONTACT_EMAIL}
            </a>
            <p className="mt-3 text-xs leading-6 text-muted">
              Select the email link and include the details below. This currently
              opens your email application; it is not an in-product complaint
              form or automated case-tracking service.
            </p>
          </div>
          <h3 className="font-semibold text-fg">Please include</h3>
          <ul className="list-disc space-y-2 pl-5">
            <li>Your full name, organization (if applicable), and contact email.</li>
            <li>The film/title and the exact Crayons Bridge URL or asset description you are reporting.</li>
            <li>A description of the copyrighted work and the rights you own or are authorized to represent.</li>
            <li>Evidence of ownership or authority, such as relevant registration, assignment, licence, or authorization documents, with sensitive unrelated information redacted.</li>
            <li>A clear explanation of why the identified use is unauthorized and the action you request.</li>
            <li>A good-faith statement that the information in your notice is accurate and that you are the rights holder or authorized to act for them.</li>
            <li>Your electronic or physical signature, or typed full name as an electronic signature.</li>
          </ul>
          <p>
            Do not email original film masters, screeners, passwords, payment
            credentials, government identity documents, or unrelated personal
            information. Share only evidence reasonably necessary to assess the
            complaint. If secure evidence transfer is required, ask us for an
            appropriate channel.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-7 text-muted">
          <h2 className="font-semibold text-fg">2. Review and action</h2>
          <p>
            We review notices for completeness, specificity, and supporting
            information. We may ask for clarification or further evidence. Where
            appropriate and consistent with applicable law, contractual rights,
            and platform safety, we may restrict access to the identified
            material while reviewing it, remove or disable access to material
            found to be unauthorized, or take other proportionate action.
          </p>
          <p>
            We may notify the relevant uploader or account holder and provide
            them an opportunity to respond where appropriate and legally
            permitted. We may preserve relevant records and take action against
            repeated or deliberate misuse of the service.
          </p>
          <p>
            Submitting a notice does not guarantee removal. We do not decide
            disputed ownership conclusively through this email process, and may
            request that parties resolve complex ownership or contractual
            disputes through the appropriate legal process.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-7 text-muted">
          <h2 className="font-semibold text-fg">3. Response or counter-notice</h2>
          <p>
            If you uploaded or manage material that has been reported, and
            believe it was identified in error or that you have the necessary
            rights or authorization, reply to the notice you received or email
            the contact above with the subject “Copyright Notice Response”.
            Identify the material and explain the basis for your response,
            including relevant licence, ownership, or authorization evidence.
          </p>
          <p>
            We will review the response and may request further information.
            Access may remain restricted while a genuine dispute is assessed.
            This contact process is not a representation that a statutory
            counter-notice procedure applies or that material will automatically
            be restored after a response.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-7 text-muted">
          <h2 className="font-semibold text-fg">4. Accuracy and misuse</h2>
          <p>
            Notices and responses should be truthful, made in good faith, and
            supported by the information reasonably available to the sender.
            Knowingly false, misleading, or abusive complaints may have legal
            consequences and may result in appropriate action under our Terms
            and applicable law.
          </p>
        </section>

        <section className="space-y-3 text-sm leading-7 text-muted">
          <h2 className="font-semibold text-fg">5. Applicable law and important information</h2>
          <p>
            Crayons Bridge is operated by StreamVista OPC Pvt Ltd in India.
            Intellectual property complaints are assessed under applicable
            Indian law and any other law that may apply to the relevant content,
            parties, or territory. This page is an operational reporting
            procedure; it is not legal advice and does not itself create or
            guarantee any statutory immunity, safe-harbour protection, or
            outcome under the United States Digital Millennium Copyright Act
            (DMCA).
          </p>
          <p>
            The company will maintain and publish any designated grievance
            officer details or additional statutory complaint channels where
            required by applicable law. Please use the contact above for
            copyright notices in the meantime.
          </p>
          <p>
            For general service questions, visit the{" "}
            <Link to="/contact" className="font-semibold text-accent underline">
              Contact page
            </Link>
            . This page should be reviewed by qualified Indian legal counsel
            before being treated as a complete statutory intermediary
            grievance or takedown policy.
          </p>
        </section>

        <p className="border-t border-line pt-5 text-xs text-muted">
          Last updated: 3 December 2026.
        </p>
      </article>
    </main>
  );
}

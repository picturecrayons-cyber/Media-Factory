import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/terms")({ component: Terms });

function Terms() {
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
            Terms &amp; Conditions
          </h1>
          <p className="mt-3 text-sm leading-7 text-muted">
            These Terms &amp; Conditions govern your access to and use of Crayons
            Bridge, including its content submission, media workflow, rights
            management, licensing, delivery, workspace, and related services.
          </p>
        </header>

        <section className="space-y-5 text-sm leading-7 text-muted">
          <div>
            <h2 className="font-semibold text-fg">1. About the service</h2>
            <p>
              Crayons Bridge is operated by StreamVista OPC Pvt Ltd. The service
              provides tools and workflows for managing media titles, assets,
              rights information, licensing discussions, and authorized
              delivery. Features may vary by account, plan, or written agreement.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">2. Accounts and accurate information</h2>
            <p>
              You must provide accurate, current information and keep your
              account credentials secure. You are responsible for activity
              carried out through your account and must promptly notify us of
              suspected unauthorized access.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">3. Content, rights, and permissions</h2>
            <p>
              You may submit or manage only content and materials that you own
              or are authorized to represent, store, process, or license. You
              are responsible for obtaining and maintaining the permissions,
              releases, music clearances, and other rights required for your
              intended use, and for ensuring that submitted information is
              accurate.
            </p>
            <p>
              Uploading, listing, previewing, or discussing a title on Crayons
              Bridge does not by itself transfer ownership or grant a buyer any
              licence. Any licence, sale, exclusivity, territory, term, or
              distribution right must be documented in the applicable written
              agreement and authorized by the relevant rights holder.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">4. Evidence submission and review</h2>
            <p>
              A creator, producer, studio, rights holder, or authorized
              representative may submit documents and other records as evidence
              for a title. Depending on the matter, evidence may include
              ownership declarations, producer or chain-of-title records,
              agreements, amendments, correspondence, invoices, certificates,
              releases, and supporting identity or authority records. The
              platform will record submitted evidence as submitted evidence and
              may preserve its source, title association, version, submission
              time, and review history.
            </p>
            <p>
              Submission or upload is not, by itself, verification, acceptance,
              legal clearance, proof of execution, transfer of copyright, or a
              grant of distribution or OTT/TVOD rights. An unsigned, draft,
              incomplete, expired, disputed, or unexecuted document must not be
              represented by the platform as an executed agreement or final
              rights grant. Such material may still be considered by the
              authorized reviewer as supporting evidence, together with other
              relevant records and applicable law.
            </p>
            <p>
              Evidence is assessed title by title and for the relevant version,
              rights category, territory, language, platform, term, exclusivity,
              and commercial scope. A document relating to one title, version,
              language, territory, or exploitation right does not automatically
              establish rights for another.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">5. Super Admin title-specific review</h2>
            <p>
              An authorized Super Admin with the required legal-review
              permission may review the submitted evidence and record one
              title-specific decision: approved, rejected, action required,
              pending, or not verified. The decision must identify the title,
              evidence reviewed, decision time, and supporting rationale in the
              platform audit trail. Uploading a document records EVIDENCE
              SUBMITTED only; it does not automatically approve ownership,
              copyright, distribution, or OTT/TVOD rights.
            </p>
            <p>
              An unsigned or draft document may be considered as supporting
              evidence and must not be rejected solely because it is unsigned.
              The Super Admin must assess whether the complete evidence supports
              the specific rights, territory, language, platform, and term being
              approved. A Super Admin decision records the platform's review
              outcome; it does not create rights that the submitter does not
              own or have authority to grant. These workflows do not constitute
              a legal opinion or guarantee that a third party will not dispute
              a claimed right.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">6. Bridge-to-Loop publication authorization</h2>
            <p>
              Crayons Bridge is the control plane for title, rights, legal,
              technical, commercial, and delivery approvals. Crayons Loop is a
              consumer delivery service. A title may be published or made
              available on Loop only after the applicable title-specific gates
              have passed and the platform records an authorized publication
              decision. These gates include, as applicable, rights and Legal
              clearance, technical QC, master and asset integrity, artwork,
              subtitles and metadata, packaging, delivery readiness, an
              authorized Loop licence, and commercial configuration.
            </p>
            <p>
              A title with Legal status pending, rejected, action required, or
              not verified must remain blocked from publication. Publication
              must fail closed if a required gate, evidence reference,
              Super Admin decision, or authorization is missing, expired,
              revoked, or inconsistent. Passing one gate does not imply that
              another gate has passed. Super Admin approval does not waive QC,
              a valid Loop licence, asset integrity, packaging, delivery, or
              commercial requirements.
            </p>
            <p>
              Only titles individually cleared and authorized may be published.
              Approval of one title does not approve any other title or the
              entire catalogue. Publication status, buyer visibility, and
              playback authorization are separate states and must not be
              inferred from a title's presence in Bridge, a successful upload,
              or a draft Loop listing.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">7. Payments, entitlement, and playback</h2>
            <p>
              Where Loop offers a paid rental or other transaction, a successful
              payment alone does not grant playback access unless the platform
              has verified the payment and created the corresponding valid
              title-specific entitlement. Playback must be authorized against
              that entitlement and the applicable title publication and licence
              status. Failed, pending, reversed, refunded, disputed, or
              unverified payments must not create or preserve an unauthorized
              entitlement. Revenue reporting and settlement must reconcile to
              verified transactions and the applicable written commercial
              terms.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">8. Orders, fees, and payments</h2>
            <p>
              Where a paid service or transaction is offered, the applicable
              price, billing frequency, currency, and taxes will be shown before
              you confirm payment. You authorize the payment method you select
              to be charged for the amount presented at checkout. Payments may
              be processed by a third-party payment provider and are subject to
              that provider's applicable terms. An order or payment is treated
              as confirmed only when the service or payment provider confirms
              its status.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">9. Refunds and cancellations</h2>
            <p>
              Refund and cancellation terms, where applicable, are the terms
              displayed for the specific transaction and any separate written
              agreement, subject to applicable law. Please review those terms
              before confirming a purchase or paid service. For assistance,
              contact the Crayons Bridge team through the Contact page. Nothing
              in these Terms limits rights that cannot lawfully be excluded.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">10. Acceptable use and service availability</h2>
            <p>
              You must not use the service to infringe intellectual property,
              violate privacy or law, misrepresent ownership, bypass access
              controls, distribute content without authorization, or interfere
              with the service or other users. We may restrict or suspend access
              where reasonably necessary for security, suspected misuse, legal
              compliance, or protection of users and content.
            </p>
            <p>
              We aim to provide a reliable service but do not guarantee
              uninterrupted availability, error-free operation, or that a
              submitted title will receive a buyer, licence, or distribution
              offer.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">11. Intellectual property</h2>
            <p>
              The platform, its software, branding, and service materials are
              owned by or licensed to their respective rights holders. Except
              for the limited access needed to use the service, no ownership or
              other rights are granted to you in those materials. You retain
              rights in your content, subject to the permissions needed to
              provide the service and any separate agreement you accept.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">12. Third-party services</h2>
            <p>
              The service may link to or rely on third-party tools, payment
              providers, or storage services. Their services are subject to
              their own terms and availability; we are not responsible for
              independent third-party services to the extent permitted by law.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">13. Suspension and termination</h2>
            <p>
              You may stop using the service at any time. We may suspend or
              terminate access for a material breach of these Terms, unlawful
              activity, security risks, or where required by law or an applicable
              agreement. Any surviving payment obligations, rights restrictions,
              and provisions that by their nature continue will remain effective.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">14. Liability</h2>
            <p>
              To the extent permitted by applicable law, the service is provided
              on an as-available basis, and we exclude warranties that cannot
              otherwise be implied or that may lawfully be excluded. Nothing in
              these Terms excludes liability or consumer rights that cannot
              legally be excluded or limited.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">15. Privacy and updates</h2>
            <p>
              Our handling of personal information is described in the{" "}
              <Link to="/privacy" className="font-semibold text-accent underline">
                Privacy Policy
              </Link>
              . We may update these Terms from time to time by publishing a
              revised version on this page. The updated date below indicates
              when this page was last revised. Where required, we will request
              renewed acceptance of material changes and retain the applicable
              Terms version and acceptance record.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">16. No waiver of mandatory rights</h2>
            <p>
              Nothing in these Terms waives or replaces any right, consent,
              signature, licence, statutory obligation, grievance mechanism, or
              consumer protection requirement that applicable law requires.
              These Terms do not amend or replace a separate executed title
              agreement. If a specific written agreement conflicts with these
              Terms for its subject matter, the specific agreement will govern
              to the extent legally permitted.
            </p>
          </div>

          <div>
            <h2 className="font-semibold text-fg">17. Contact</h2>
            <p>
              For questions about these Terms, payments, or the service, use the{" "}
              <Link to="/contact" className="font-semibold text-accent underline">
                Contact page
              </Link>
              . Specific transactions or licensing arrangements may also be
              governed by separate written agreements.
            </p>
          </div>
        </section>

        <p className="border-t border-line pt-5 text-xs text-muted">
          Last updated: 11 December 2026.
        </p>
      </article>
    </main>
  );
}

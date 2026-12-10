import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/legal/$slug")({ component: LegalPage });

type LegalSection = { heading: string; paragraphs: string[] };

type LegalPageContent = { title: string; intro: string; sections: LegalSection[] };

const PAGES: Record<string, LegalPageContent> = {
  "content-rights": {
    title: "Content Rights Declaration",
    intro: "This declaration explains the rights and authority information that a person or organisation must provide before a title can be considered for licensing or distribution through Crayons Bridge.",
    sections: [
      { heading: "Your authority to submit", paragraphs: [
        "Submit a title only if you are its owner or have documented authority to represent the relevant rights holder. A creator, producer, studio, distributor or agent must accurately state the capacity in which they act.",
        "You are responsible for ensuring that the information and documents you provide are complete, current and not misleading."
      ]},
      { heading: "Rights evidence", paragraphs: [
        "Depending on the title and proposed use, evidence may include chain-of-title records, production or assignment agreements, author or performer releases, music and archive clearances, distribution mandates, and executed licences.",
        "Provide the territory, language, media or platform, exploitation category, exclusivity, start date, end date and any applicable restrictions. Identify rights that are unavailable, disputed, encumbered or subject to third-party approval."
      ]},
      { heading: "Review and publication controls", paragraphs: [
        "A submission, upload, catalogue entry or successful technical quality check is not an approval of ownership and does not create a licence. Crayons Bridge may request further evidence, refer materials for legal review, restrict access or decline a submission.",
        "A title may be offered to a buyer or published to a connected destination only after the applicable quality, legal, rights, commercial and authorization checks have been completed. A connected streaming destination is not automatically entitled to publish every catalogue title."
      ]},
      { heading: "Changes and disputes", paragraphs: [
        "Notify Crayons Bridge promptly if ownership, representation authority, rights scope, validity dates or a third-party claim changes. Do not continue offering rights that you no longer control.",
        "For a rights correction or claim, use the Contact page and include the title name, your role, a concise description and safe contact details. Do not email passwords or payment credentials."
      ]}
    ]
  },
  "licensing-deals": {
    title: "Licensing & Deal Terms",
    intro: "This page describes the information used to document a proposed content licence. It is a process guide, not an offer, licence grant or substitute for a signed transaction agreement.",
    sections: [
      { heading: "Deal-specific written agreement", paragraphs: [
        "No licence, sale, assignment, exclusivity or distribution right is granted merely because a title is uploaded, listed, viewed, shortlisted, discussed or technically delivered through Crayons Bridge.",
        "A transaction becomes binding only when the relevant parties have approved and executed the applicable written agreement, subject to its stated conditions and applicable law."
      ]},
      { heading: "Commercial and rights scope", paragraphs: [
        "A deal record should identify the rights holder and authorized counterparty; title and version; permitted platforms or modes of exploitation; territory; language; exclusivity; term; release or availability window; and any holdbacks or restrictions.",
        "The parties should document the licence fee or revenue share, reporting basis, payment schedule, taxes, deductions, currency, invoicing requirements, delivery costs and any minimum guarantees or performance conditions that apply."
      ]},
      { heading: "Approvals and delivery", paragraphs: [
        "Rights evidence, legal review, quality-control status, buyer authorization, payment conditions and delivery specifications may be required before a deal is activated or content is released.",
        "A technical delivery receipt confirms only the stated delivery event. It does not by itself confirm acceptance, transfer of ownership or satisfaction of every commercial obligation."
      ]},
      { heading: "Changes, termination and records", paragraphs: [
        "Changes to territory, term, platform, exclusivity, commercial share or other material terms should be recorded in a written amendment accepted by the relevant parties.",
        "The signed agreement and its schedules govern if they differ from this general information page or from a platform display. Keep your own copy of all executed documents."
      ]}
    ]
  },
  "acceptable-use": {
    title: "Acceptable Use & Security",
    intro: "Crayons Bridge is intended for authorized media operations, rights administration, licensing and delivery. These requirements help protect content, accounts and other platform users.",
    sections: [
      { heading: "Authorized use", paragraphs: [
        "Use the service only for lawful business and creative activities and only with the permissions required for the content, personal information and materials you submit or access.",
        "Do not misrepresent ownership or authority, upload infringing or unlawful material, bypass licensing restrictions, or use another person's account or workspace without permission."
      ]},
      { heading: "Account and access security", paragraphs: [
        "Keep passwords, one-time codes, recovery links, API credentials and access tokens confidential. Use strong unique credentials and any additional authentication controls made available to your account.",
        "Grant workspace access only to people who need it, review access when roles change, and promptly report suspected account compromise or unauthorized access."
      ]},
      { heading: "Platform and data protection", paragraphs: [
        "Do not probe, scan, disrupt, reverse engineer or attempt to bypass platform security controls; introduce malware; scrape restricted data; or interfere with another user's access or content.",
        "Do not expose private screeners, download links, personal information, confidential deal terms or internal records to unauthorized recipients. Use approved sharing and delivery controls."
      ]},
      { heading: "Enforcement and reporting", paragraphs: [
        "We may investigate reported misuse and restrict access or content where reasonably necessary to protect users, comply with law, respond to a credible rights claim or address a security risk.",
        "Report suspected abuse or vulnerabilities through the Contact page. Provide enough information to identify the affected page or title, but do not send passwords, secret keys or exploit payloads."
      ]}
    ]
  },
  "copyright-disputes": {
    title: "Copyright & Content Disputes",
    intro: "This page explains how to notify Crayons Bridge about a suspected copyright, ownership, licensing or other content-rights dispute.",
    sections: [
      { heading: "Submit a clear notice", paragraphs: [
        "Identify the work or title, the specific asset or material in question, the location where it appears on Crayons Bridge, and the right or authority you believe is affected.",
        "Explain the basis of your claim and provide your name, organisation (if applicable), role, and a reliable contact method. Include supporting documents or evidence where available and safe to share."
      ]},
      { heading: "Good-faith information", paragraphs: [
        "Provide accurate information and make clear which statements are based on your direct knowledge. Do not submit knowingly false, misleading or abusive claims.",
        "If you represent a rights holder, explain your authority to act. If the issue concerns a licence, identify the relevant agreement or deal reference and the disputed term where possible."
      ]},
      { heading: "Review and interim measures", paragraphs: [
        "We may acknowledge the notice, request clarification or additional evidence, contact relevant account holders, refer the matter for legal review, or apply proportionate access restrictions while a credible dispute is assessed.",
        "A notice does not automatically establish infringement or determine ownership. Outcomes depend on the evidence, applicable agreements and law."
      ]},
      { heading: "Response and resolution", paragraphs: [
        "Affected users may be asked to provide a response and supporting authorization. We may correct metadata, restrict access, restore access or take other appropriate action after review.",
        "For notices and responses, use the Contact page with the subject line 'Copyright or Content Rights Notice'. Do not include passwords, payment credentials or unnecessary personal data."
      ]}
    ]
  },
  grievance: {
    title: "Grievance & Legal Contact",
    intro: "Use this page to raise a service, privacy, content-rights, licensing or legal concern with the Crayons Bridge team.",
    sections: [
      { heading: "How to raise a grievance", paragraphs: [
        "Email the contact address below with the subject 'Crayons Bridge Grievance'. Include your name, organisation (if relevant), account or title reference where applicable, a concise description of the issue, and the outcome you are requesting.",
        "Attach only documents necessary to understand the concern. Remove passwords, one-time codes, payment card details and unrelated personal information before sending."
      ]},
      { heading: "Review process", paragraphs: [
        "The team will review the information provided and may request clarification or supporting evidence. Response time can depend on the nature, urgency and completeness of the request.",
        "Where a concern relates to a specific transaction, rights grant or distribution arrangement, the applicable signed agreement and its stated notice process may also apply."
      ]},
      { heading: "Urgent security and rights concerns", paragraphs: [
        "For suspected account compromise, unauthorized disclosure or an urgent content-rights issue, identify the affected account, title or asset and explain the immediate risk so the request can be triaged.",
        "Do not use this page as an emergency service. Where a matter requires immediate action by a public authority or emergency service, contact the appropriate authority directly."
      ]},
      { heading: "Contact", paragraphs: [
        "Email: abijithasokan@crayonspictures.com",
        "Operator: StreamVista OPC Pvt Ltd, for Crayons Bridge. Please use the email address above for the initial written notice; do not assume that a notice has been accepted until you receive an acknowledgement."
      ]}
    ]
  }
};

function LegalPage() {
  const { slug } = Route.useParams();
  const page = PAGES[slug];

  if (!page) {
    return (
      <main className="grid min-h-screen place-items-center bg-white p-6 text-fg">
        <section className="max-w-xl rounded-3xl border border-line bg-surface p-8">
          <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
          <h1 className="mt-6 font-display text-3xl font-semibold">Page not found</h1>
          <p className="mt-3 text-sm leading-7 text-muted">The requested legal information page does not exist.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-white px-5 py-12 text-fg sm:px-6">
      <article className="mx-auto max-w-3xl space-y-7 rounded-3xl border border-line bg-surface p-7 sm:p-10">
        <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
        <header>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">StreamVista OPC Pvt Ltd · Crayons Bridge</p>
          <h1 className="mt-2 font-display text-4xl font-semibold">{page.title}</h1>
          <p className="mt-3 text-sm leading-7 text-muted">{page.intro}</p>
        </header>
        <div className="space-y-6 text-sm leading-7 text-muted">
          {page.sections.map((section) => (
            <section key={section.heading} className="space-y-2">
              <h2 className="font-semibold text-fg">{section.heading}</h2>
              {section.paragraphs.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </section>
          ))}
        </div>
        <div className="border-t border-line pt-5 text-xs text-muted">
          <p>General information only. Applicable law and the relevant signed agreement govern where they address a specific matter.</p>
          <p className="mt-2">Last updated: 5 December 2026.</p>
          <p className="mt-3"><Link to="/contact" className="font-semibold text-accent underline">Contact Crayons Bridge</Link> · <Link to="/privacy" className="font-semibold text-accent underline">Privacy Policy</Link> · <Link to="/terms" className="font-semibold text-accent underline">Terms of Use</Link></p>
        </div>
      </article>
    </main>
  );
}

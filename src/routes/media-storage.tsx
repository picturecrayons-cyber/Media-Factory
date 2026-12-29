import { createFileRoute, Link } from "@tanstack/react-router";
import { PublicShell } from "@/components/bridge/public-catalogue";

export const Route = createFileRoute("/media-storage")({
  head: () => ({
    meta: [
      { title: "Film & Media Storage | Crayons Bridge" },
      {
        name: "description",
        content:
          "Explore media storage for film masters, proxies, artwork, subtitles and project files. Request a scoped capacity, retention and recovery proposal from Crayons Bridge.",
      },
      { property: "og:title", content: "Film & Media Storage | Crayons Bridge" },
      {
        property: "og:description",
        content:
          "A structured storage workflow for film and studio media, with capacity, retention and recovery scoped before activation.",
      },
    ],
  }),
  component: MediaStoragePage,
});

const ASSET_GROUPS = [
  {
    number: "01",
    title: "Masters & source media",
    description:
      "Feature masters, mezzanine files, camera originals and approved source material, organised around the relevant title or project.",
    examples: "Master files · Camera originals · Audio stems",
  },
  {
    number: "02",
    title: "Proxies & review copies",
    description:
      "Review-friendly derivatives kept distinct from authoritative source assets, with a clear relationship to the original media.",
    examples: "Review proxies · Trailers · Preview exports",
  },
  {
    number: "03",
    title: "Artwork & metadata",
    description:
      "Keep the supporting files that make a title usable and deliverable together with its project record.",
    examples: "Posters · Stills · Subtitles · Metadata",
  },
  {
    number: "04",
    title: "Recovery & archive",
    description:
      "Plan retention periods, recovery copies and retrieval expectations for the assets that need to remain available.",
    examples: "Archive copies · Recovery planning · Retrieval",
  },
];

const WORKFLOW = [
  {
    number: "01",
    title: "Share your storage brief",
    description:
      "Tell us the library size, asset types, current location, expected growth and who needs access.",
  },
  {
    number: "02",
    title: "Scope the service",
    description:
      "We confirm capacity, transfer method, retention, recovery expectations, access roles and any applicable limits.",
  },
  {
    number: "03",
    title: "Review the proposal",
    description:
      "Receive the written scope, availability confirmation, price and terms. Nothing is ordered or charged at enquiry stage.",
  },
  {
    number: "04",
    title: "Activate the agreed workflow",
    description:
      "After the agreement and payment steps are complete, the authorised ingest, verification and retrieval workflow can be enabled.",
  },
];

const SCOPE_ITEMS = [
  "Current library size and expected monthly growth",
  "Master, proxy, artwork, subtitle and document volumes",
  "Initial upload size and ongoing transfer requirements",
  "Retention period and retrieval frequency",
  "Recovery-copy requirements and recovery objectives",
  "People, organisations and access permissions",
];

const FAQS = [
  {
    question: "What types of media can I enquire about?",
    answer:
      "You can request a proposal for film masters, camera originals, proxies, trailers, artwork, subtitles, audio and supporting project documents. The final accepted file types and limits are confirmed in the service scope.",
  },
  {
    question: "Is there a fixed storage price on this page?",
    answer:
      "No. Current customer rates are not published here. Capacity, transfer, retention and recovery requirements are reviewed first, then the team provides a written quote for approval.",
  },
  {
    question: "Can I move an existing film library?",
    answer:
      "Yes, you can describe an existing library in your enquiry. The team will assess the source location, total data size, transfer method, integrity checks and expected timeline before confirming whether the migration can be supported.",
  },
  {
    question: "How are uploads and file integrity handled?",
    answer:
      "The proposed workflow can include controlled ingest and checksum verification. The exact verification steps, supported formats and acceptance criteria are documented in the proposal before activation.",
  },
  {
    question: "Does an enquiry activate storage or start billing?",
    answer:
      "No. Submitting an enquiry does not create a storage order, grant access or start billing. Service availability, price, retention and terms must be confirmed and accepted first.",
  },
];

function MediaStoragePage() {
  return (
    <PublicShell bare>
      <main>
        <section className="border-b border-line bg-surface">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
                Crayons Bridge · Media storage
              </p>
              <h1 className="mt-4 max-w-3xl font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl lg:text-6xl">
                Your film library deserves more than a folder.
              </h1>
              <p className="mt-6 max-w-2xl text-base leading-8 text-muted sm:text-lg">
                Bring masters, proxies, artwork, subtitles and project documents into a
                structured media-storage workflow. Plan capacity, transfer, access,
                retention and recovery around the way your studio works.
              </p>
              <p className="mt-4 max-w-2xl text-sm leading-7 text-muted">
                For independent producers, production houses, post-production teams and
                content owners managing growing media libraries.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  to="/contact"
                  search={{ service: "cloud-storage" }}
                  className="inline-flex min-h-12 items-center justify-center rounded-full bg-fg px-6 text-sm font-semibold text-bg transition hover:opacity-90"
                >
                  Request a storage proposal
                  <span aria-hidden="true" className="ml-2">→</span>
                </Link>
                <a
                  href="#storage-workflow"
                  className="inline-flex min-h-12 items-center justify-center rounded-full border border-line-strong px-6 text-sm font-semibold transition hover:border-accent hover:text-accent"
                >
                  See how it works
                </a>
              </div>
              <p className="mt-4 text-xs leading-6 text-muted">
                Enquiry is free. No order or payment is created until the scope, availability
                and written terms are accepted.
              </p>
            </div>

            <aside className="rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-8">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
                    One storage brief
                  </p>
                  <h2 className="mt-2 font-display text-2xl font-semibold">
                    Built around your media
                  </h2>
                </div>
                <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                  Quote first
                </span>
              </div>
              <div className="mt-7 space-y-4">
                {[
                  ["Film masters", "Authoritative files and source material"],
                  ["Proxies & review", "Working copies for review and collaboration"],
                  ["Artwork & subtitles", "The assets that support each release"],
                  ["Archive & recovery", "Retention and retrieval requirements"],
                ].map(([title, description], index) => (
                  <div key={title} className="flex gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface font-mono text-xs font-semibold text-accent">
                      0{index + 1}
                    </span>
                    <div>
                      <p className="text-sm font-semibold">{title}</p>
                      <p className="mt-0.5 text-xs leading-5 text-muted">{description}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-7 rounded-2xl bg-surface p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Infrastructure direction
                </p>
                <p className="mt-1 text-sm font-semibold">
                  Oracle Cloud Infrastructure · Mumbai
                </p>
                <p className="mt-1 text-xs leading-5 text-muted">
                  The storage architecture is based on OCI Object Storage. Capacity and
                  service activation are confirmed against current availability for each
                  proposal.
                </p>
              </div>
            </aside>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-14 sm:px-6 sm:py-16">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
              What you can organise
            </p>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Every asset has a place in the project.
            </h2>
            <p className="mt-4 text-sm leading-7 text-muted">
              Keep source media, working copies and delivery assets clearly distinguished.
              The final folder structure, metadata and access model are agreed for each
              studio or title.
            </p>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {ASSET_GROUPS.map((item) => (
              <article
                key={item.number}
                className="rounded-2xl border border-line bg-white p-6 transition hover:border-line-strong"
              >
                <p className="font-mono text-xs font-semibold text-accent">{item.number}</p>
                <h3 className="mt-3 font-display text-xl font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm leading-7 text-muted">{item.description}</p>
                <p className="mt-4 border-t border-line pt-4 text-xs font-medium leading-6 text-muted">
                  {item.examples}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section id="storage-workflow" className="scroll-mt-24 border-y border-line bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-14 sm:px-6 sm:py-16">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
                A clear path from enquiry to activation
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Scope it properly. Then move the media.
              </h2>
            </div>
            <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {WORKFLOW.map((step) => (
                <li key={step.number} className="rounded-2xl border border-line bg-white p-5">
                  <p className="font-mono text-xs font-semibold text-accent">STEP {step.number}</p>
                  <h3 className="mt-3 font-display text-lg font-semibold">{step.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-muted">{step.description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:px-6 sm:py-16 lg:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
              Your storage proposal
            </p>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Capacity is only one part of the brief.
            </h2>
            <p className="mt-4 text-sm leading-7 text-muted">
              A useful quote should account for how the media arrives, who needs it, how
              long it stays and how it is recovered. Share these details so the team can
              scope the right configuration.
            </p>
            <Link
              to="/contact"
              search={{ service: "cloud-storage" }}
              className="mt-7 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold transition hover:border-accent hover:text-accent"
            >
              Start my storage enquiry →
            </Link>
          </div>
          <div className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
            <h3 className="font-display text-xl font-semibold">What we will scope</h3>
            <ul className="mt-5 space-y-3">
              {SCOPE_ITEMS.map((item) => (
                <li key={item} className="flex gap-3 text-sm leading-6">
                  <span aria-hidden="true" className="mt-0.5 font-semibold text-accent">✓</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-y border-line bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-14 sm:px-6 sm:py-16">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
                Frequently asked questions
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Before you send your enquiry.
              </h2>
            </div>
            <div className="mt-7 divide-y divide-line rounded-2xl border border-line bg-white px-5 sm:px-7">
              {FAQS.map((item) => (
                <details key={item.question} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left text-sm font-semibold [&::-webkit-details-marker]:hidden">
                    {item.question}
                    <span aria-hidden="true" className="shrink-0 text-lg text-accent transition group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-3 max-w-3xl text-sm leading-7 text-muted">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-14 sm:px-6 sm:py-16">
          <div className="rounded-3xl bg-fg px-6 py-10 text-bg sm:px-10 sm:py-12">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-bg/65">
              Start with your storage requirement
            </p>
            <div className="mt-3 grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end">
              <div>
                <h2 className="max-w-3xl font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                  Tell us what your studio needs to keep.
                </h2>
                <p className="mt-4 max-w-2xl text-sm leading-7 text-bg/75">
                  Share your library size, asset mix and retention needs. The Bridge team
                  will review the request and confirm service availability, scope and price
                  in writing before any order.
                </p>
              </div>
              <Link
                to="/contact"
                search={{ service: "cloud-storage" }}
                className="inline-flex min-h-12 items-center justify-center rounded-full bg-white px-6 text-sm font-semibold text-fg transition hover:bg-bg/90"
              >
                Request a storage proposal →
              </Link>
            </div>
          </div>
          <p className="mt-5 text-center text-xs leading-6 text-muted">
            Storage is subject to verified availability, accepted file types, agreed
            capacity, retention terms and written confirmation. An enquiry is not an order
            or a service-level commitment.
          </p>
        </section>
      </main>
    </PublicShell>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PartnerChannels, PublicShell } from "@/components/bridge/public-catalogue";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/pricing")({
  head: () => ({ meta: [
    { title: "Pricing | Crayons Bridge" },
    { name: "description", content: "Paid Story / Concept submissions, secure media storage packages, DIT services and film licensing opportunities through Crayons Bridge." },
  ] }),
  component: Pricing,
});

function Pricing() {
  // Same server-authoritative fee as checkout; ₹999 is only the initial
  // paint so the price is visible immediately, then the server value wins.
  const storyFeeQ = useQuery({
    queryKey: ["public-story-fee"],
    queryFn: () => getPublicStoryConceptFee(),
    initialData: { feePaise: 99900, feeLabel: "₹999", currency: "INR" },
    initialDataUpdatedAt: 0,
    retry: 1,
  });
  const cards = [
    {
      price: `${storyFeeQ.data.feeLabel} / submission`,
      name: "Story / Concept",
      body: "Fixed price. One payment, one submission credit. Submit an original story, script, screenplay or concept for Bridge review.",
      cta: "Submit Story / Concept",
      href: "/submit-concept",
    },
    {
      price: "Metadata first · storage required for uploads",
      name: "Finished Film",
      body: "Create a film record and submit metadata. Purchase storage before uploading trailers, artwork, supporting documents or the master film.",
      cta: "Create film record",
      href: "/submit-film",
    },
    {
      price: "Paid plans · capacity based",
      name: "Secure Media Storage",
      body: "Paid storage options for masters, trailers, artwork, scripts and supporting documents. Capacity, retention and recovery terms are confirmed before an order.",
      cta: "Explore storage options",
      href: "/media-storage",
    },
    {
      price: "Quote on enquiry",
      name: "DIT & Studio Services",
      body: "DIT Agent, camera-card verification, catalogue preparation and authorised media handover — scoped and priced for each Studio or project.",
      cta: "See Studio services",
      href: "/services",
    },
    {
      price: "No access fee · reviewed",
      name: "Buyers",
      body: "Private catalogue access and licensing enquiries after account review. Licensing terms are confirmed in writing during enquiry.",
      cta: "Open buyer dashboard",
      href: "/buyer",
    },
    {
      price: "No access fee · reviewed",
      name: "Investors",
      body: "Private opportunities mapped to your account after review. No access fee and no investment return is promised.",
      cta: "Request investor access",
      href: "/contact?audience=investor",
    },
  ];
  return (
    <PublicShell
      eyebrow="Crayons Bridge · Pricing"
      title="Prices up front. No surprises."
      intro="Fixed where the price is fixed, quote-on-enquiry where scope decides — and nothing is charged before you accept a quote."
    >
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <article key={card.name} className="flex flex-col rounded-3xl border border-line bg-surface p-6">
            <p className="text-sm font-semibold text-accent">{card.price}</p>
            <h2 className="mt-2 font-display text-xl font-semibold">{card.name}</h2>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">{card.body}</p>
            <a href={card.href} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">
              {card.cta}
            </a>
          </article>
        ))}
      </div>
      <section aria-label="How payment works" className="mt-10 rounded-3xl border border-line bg-surface p-6 sm:p-8">
        <h2 className="font-display text-xl font-semibold">How payment works</h2>
        <ol className="mt-4 grid gap-4 text-sm leading-6 text-muted sm:grid-cols-3">
          <li><strong className="text-fg">1. Add metadata.</strong> Create the film or IP record. Metadata entry is separate from media storage.</li>
          <li><strong className="text-fg">2. Choose storage.</strong> Confirm capacity, retention, recovery and transfer requirements before ordering.</li>
          <li><strong className="text-fg">3. Purchase the product.</strong> Story submissions, storage and Studio services are charged according to their displayed or accepted price.</li>
        </ol>
        <p className="mt-4 text-sm text-muted">Payment never buys QC, Legal, rights or publication approval — those reviews stay independent.</p>
      </section>
      <PartnerChannels />
      <p className="mt-8 text-sm text-muted">
        Something else? <Link to="/contact" className="font-semibold text-accent">Talk to Bridge →</Link>
      </p>
    </PublicShell>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PartnerChannels, PublicShell } from "@/components/bridge/public-catalogue";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/pricing")({
  head: () => ({ meta: [
    { title: "Pricing | Crayons Bridge" },
    { name: "description", content: "Story / Concept ₹999 per submission. Finished film submission free. Media services quote on enquiry — no charge to enquire. Buyers and investors: reviewed access, no access fee." },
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
      body: "Fixed price. One payment, one submission credit. Reviewed for original series, film or documentary, then shared privately with buyers.",
      cta: "Submit a story",
      href: "/signup?role=creator",
    },
    {
      price: "Free submission",
      name: "Finished Film",
      body: "No submission fee. After independent review and agreement, offered for worldwide licensing to buyers and investors.",
      cta: "Submit a film",
      href: "/signup?role=creator",
    },
    {
      price: "Quote on enquiry",
      name: "Media Services",
      body: "Cloud storage, DIT Agent, mastering & streaming copy, post-production, QC, subtitles and delivery — scoped per project. No charge to enquire.",
      cta: "See services",
      href: "/services",
    },
    {
      price: "No access fee · reviewed",
      name: "Buyers",
      body: "Private catalogue access and licensing enquiries after account review. Licensing terms are confirmed in writing during enquiry.",
      cta: "Request buyer access",
      href: "/contact?audience=buyer",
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
          <li><strong className="text-fg">1. Enquire free.</strong> Tell us the film or service you need — the form is already filled in for what you chose, and enquiring is free.</li>
          <li><strong className="text-fg">2. Approve the quote.</strong> Media services are quoted per project; you approve before anything is charged.</li>
          <li><strong className="text-fg">3. Pay only then.</strong> Story submission is the one fixed fee, paid inside your account for one credit.</li>
        </ol>
        <p className="mt-4 text-sm text-muted">Payment never buys QC, Legal, rights or publication approval — those reviews stay independent.</p>
      </section>
      <PartnerChannels />
      <section className="mt-10 rounded-3xl bg-brand-navy p-8 text-white">
        <h2 className="font-display text-2xl font-semibold">Watching films?</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">
          Crayons Loop is our separate streaming destination for audiences. A plan unlocks
          trailers there; films are rented separately for ₹99 / 48 hours — a subscription
          does not include films.
        </p>
        <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="mt-5 inline-flex min-h-11 items-center rounded-full bg-white px-6 text-sm font-semibold text-brand-navy">
          Visit Crayons Loop ↗
        </a>
      </section>
      <p className="mt-8 text-sm text-muted">
        Something else? <Link to="/contact" className="font-semibold text-accent">Talk to Bridge →</Link>
      </p>
    </PublicShell>
  );
}

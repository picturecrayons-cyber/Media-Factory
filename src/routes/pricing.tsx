import { createFileRoute, Link } from "@tanstack/react-router";
import { PublicShell } from "@/components/bridge/public-catalogue";

export const Route = createFileRoute("/pricing")({
  head: () => ({ meta: [
    { title: "Pricing | Crayons Bridge" },
    { name: "description", content: "Story / Concept ₹999 per submission. Finished film review-based. Media services quote on enquiry. Buyers and investors reviewed access." },
  ] }),
  component: Pricing,
});

const CARDS = [
  {
    price: "₹999 / submission",
    name: "Story / Concept",
    body: "One payment, one submission credit. Reviewed for original series, film or documentary, then mapped privately to buyers.",
    cta: "Submit a story",
    href: "/signup",
  },
  {
    price: "Review-based",
    name: "Finished Film",
    body: "One clean submission, no submission fee. After review and agreement, offered for worldwide licensing to buyers and investors.",
    cta: "Submit a film",
    href: "/signup",
  },
  {
    price: "Quote on enquiry",
    name: "Media Services",
    body: "Cloud storage, DIT Agent, mastering & streaming copy, post-production, QC, subtitles and delivery — scoped per project.",
    cta: "See services",
    href: "/services",
  },
  {
    price: "Reviewed access",
    name: "Buyers & Investors",
    body: "Private catalogue and mapped opportunities after review. Licensing terms are confirmed during enquiry.",
    cta: "Request access",
    href: "/contact?audience=buyer",
  },
] as const;

function Pricing() {
  return (
    <PublicShell
      eyebrow="Crayons Bridge · Pricing"
      title="Prices up front. No surprises."
      intro="Fixed where the price is fixed, quote-on-enquiry where scope decides — and nothing is charged before you accept a quote."
    >
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {CARDS.map((card) => (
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
      <section className="mt-12 rounded-3xl bg-brand-navy p-8 text-white">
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

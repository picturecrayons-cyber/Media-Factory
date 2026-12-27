// Public selling surfaces: service price state comes from the central product
// catalogue and the server-controlled rate API. Do not hardcode customer rates.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { BrandMark } from "@/components/bridge/shell";
import { REVENUE_PRODUCTS, type RevenueAudience } from "@/lib/bridge/revenue-catalog";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export function PublicShell({ eyebrow, title, intro, children }: {
  eyebrow: string; title: string; intro: string; children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-white text-fg antialiased">
      <header className="sticky top-0 z-50 border-b border-line bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-5 px-5 py-3.5 sm:px-6">
          <BrandMark />
          <nav aria-label="Main navigation" className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm font-medium text-muted sm:gap-x-5">
            <Link to="/" className="hover:text-fg">Films</Link>
            <Link to="/contact" search={{ audience: "buyer" }} className="font-semibold text-fg hover:text-accent">Buyers</Link>
            <a href="/services" className="hover:text-fg">Services</a>
            <a href="/pricing" className="hover:text-fg">Pricing</a>
            <Link to="/login" className="hover:text-fg">Sign in</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{eyebrow}</p>
        <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-4 max-w-2xl leading-7 text-muted">{intro}</p>
        {children}
      </main>
      <footer className="border-t border-line px-5 py-10 text-sm text-muted sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 sm:flex-row">
          <div className="flex flex-col items-center gap-2 sm:items-start">
            <BrandMark />
            <p>© 2026 StreamVista OPC Pvt Ltd.</p>
          </div>
          <nav aria-label="Footer links" className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="hover:text-fg">Crayons Loop ↗</a>
            <a href="/pricing#partners" className="hover:text-fg">Partners</a>
            <Link to="/privacy" className="hover:text-fg">Privacy</Link>
            <Link to="/terms" className="hover:text-fg">Terms</Link>
            <Link to="/contact" className="hover:text-fg">Contact</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}


// Zero-incremental-cost revenue partner channels (2026-12-27). Every card
// lands on the existing scoped business-enquiry form — no new payment,
// account or paid tool. No commission rate or sponsor price is shown:
// terms are confirmed in writing before anything is accepted.
const PARTNER_CHANNELS = [
  {
    audience: "partner",
    badge: "No fee to enquire",
    name: "Refer a film or buyer",
    body: "Film owners, creators and sales partners: introduce a title owner or a buyer to Bridge. If a referred deal closes, it is under referral terms confirmed with you in writing first — a referral never guarantees acceptance or earnings.",
    cta: "Become a referral partner",
  },
  {
    audience: "sponsor",
    badge: "Scoped per brand",
    name: "Brand & sponsor partnerships",
    body: "Sponsor a film release or programme with Bridge and Crayons Loop. Packages are scoped to your brand and timing, with terms confirmed in writing. Sponsorship never buys QC, Legal, rights or publication approval.",
    cta: "Sponsor enquiry",
  },
  {
    audience: "territory",
    badge: "Worldwide licensing",
    name: "Festival, market & territory partners",
    body: "Sales agents and distributors: represent Bridge titles, or bring territory buyers, for festival, market and licensing deals. Representation and licensing terms are confirmed in writing before any title is offered.",
    cta: "Territory partner enquiry",
  },
] as const;

export function PartnerChannels() {
  return (
    <section id="partners" aria-label="Earn with Bridge" className="mt-14 scroll-mt-24">
      <h2 className="font-display text-2xl font-semibold">Earn with Bridge</h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
        Three more ways money moves through Bridge — referrals, sponsorship and territory
        licensing. Enquiring is free, and every commercial term is confirmed in writing
        before anything is accepted. No earnings are guaranteed.
      </p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PARTNER_CHANNELS.map((c) => (
          <article key={c.audience} className="flex flex-col rounded-3xl border border-line bg-surface p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">{c.badge}</p>
            <h3 className="mt-2 font-display text-xl font-semibold">{c.name}</h3>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">{c.body}</p>
            <Link
              to="/contact"
              search={{ audience: c.audience }}
              className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent"
            >
              {c.cta}
            </Link>
          </article>
        ))}
      </div>
    </section>
  );
}

const GROUPS: Array<{ audience: RevenueAudience; heading: string; blurb: string }> = [
  { audience: "creator", heading: "For filmmakers & studios", blurb: "From set to screen — scoped per project, quote before you pay anything." },
  { audience: "buyer", heading: "For buyers", blurb: "Reviewed access to the private catalogue and mapped titles." },
  { audience: "investor", heading: "For investors", blurb: "Reviewed access to private opportunities mapped to your account." },
];

export function ServiceGroups() {
  // Same server-authoritative fee as checkout; ₹999 is only the initial
  // paint so the price is visible immediately, then the server value wins.
  const storyFeeQ = useQuery({
    queryKey: ["public-story-fee"],
    queryFn: () => getPublicStoryConceptFee(),
    initialData: { feePaise: 99900, feeLabel: "₹999", currency: "INR" },
    initialDataUpdatedAt: 0,
    retry: 1,
  });
  const charges = [
    { price: `${storyFeeQ.data.feeLabel} / submission`, label: "Story / Concept", body: "Fixed price. One payment, one submission credit." },
    { price: "Free", label: "Finished Film submission", body: "No submission fee. Independent QC, Legal and rights review still applies." },
    { price: "Quote first", label: "Media services", body: "No charge to enquire. You see and approve the scoped quote before any payment." },
    { price: "No access fee", label: "Buyers & Investors", body: "Reviewed access to the private catalogue and mapped opportunities." },
  ];
  return (
    <>
      <section aria-label="What things cost" className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {charges.map((c) => (
          <article key={c.label} className="rounded-3xl border border-line bg-surface p-5">
            <p className="text-sm font-bold text-accent">{c.price}</p>
            <h2 className="mt-1 font-display text-lg font-semibold">{c.label}</h2>
            <p className="mt-1 text-sm leading-6 text-muted">{c.body}</p>
          </article>
        ))}
      </section>
      <nav aria-label="Services by audience" className="mt-8 flex flex-wrap gap-2">
        {GROUPS.map((g) => (
          <a key={g.audience} href={`#for-${g.audience}s`} className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-semibold hover:border-accent hover:text-accent">
            {g.heading}
          </a>
        ))}
      </nav>
      {GROUPS.map((group) => (
        <section key={group.audience} id={`for-${group.audience}s`} className="mt-14 scroll-mt-24">
          <h2 className="font-display text-2xl font-semibold">{group.heading}</h2>
          <p className="mt-1 text-sm text-muted">{group.blurb}</p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {group.audience === "creator" ? (
              <article className="flex flex-col rounded-3xl border border-accent/40 bg-surface p-6">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">{storyFeeQ.data.feeLabel} / submission · fixed price</p>
                <h3 className="mt-2 font-display text-xl font-semibold">Story / Concept submission</h3>
                <p className="mt-2 flex-1 text-sm leading-6 text-muted">One payment, one submission credit. Reviewed, then mapped privately to buyers. Create your account and pay inside — the fee does not transfer any rights.</p>
                <Link to="/signup" search={{ role: "creator" }} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-fg px-5 text-sm font-semibold text-bg hover:opacity-90">
                  Submit a story
                </Link>
              </article>
            ) : null}
            {REVENUE_PRODUCTS.filter((p) => p.audiences.includes(group.audience)).map((p) => (
              <article key={p.code} className="flex flex-col rounded-3xl border border-line bg-surface p-6">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                  {p.priceStatus === "review_required" ? "Access review required" : p.priceStatus === "free_submission" ? "Free submission · review-based" : "Quote on enquiry"}
                </p>
                <h3 className="mt-2 font-display text-xl font-semibold">{p.name}</h3>
                <p className="mt-2 flex-1 text-sm leading-6 text-muted">{p.benefit}</p>
                {p.stages ? <p className="mt-3 text-xs text-muted">{p.stages.join(" → ")}</p> : null}
                <Link
                  to="/contact"
                  search={{ product: p.code }}
                  className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent"
                >
                  {p.priceStatus === "review_required" ? "Request access review" : p.priceStatus === "free_submission" ? "Read submission requirements" : "Request quote"}
                </Link>
              </article>
            ))}
          </div>
        </section>
      ))}
      <PartnerChannels />
    </>
  );
}

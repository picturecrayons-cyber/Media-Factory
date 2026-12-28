// Public selling surfaces: service price state comes from the central product
// catalogue and the server-controlled rate API. Do not hardcode customer rates.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { BrandMark } from "@/components/bridge/shell";
import { REVENUE_PRODUCTS } from "@/lib/bridge/revenue-catalog";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

// One public header/footer for every public page (cleanup 2026-12-27):
// home, services, pricing, contact and the SEO landings all use this
// shell, so the same label always goes to the same place and the nav
// is visible and usable on a phone (it wraps to its own row).
export function PublicHeader() {
  return (
    <header className="sticky top-0 z-50 border-b border-line bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-5 gap-y-2 px-5 py-3.5 sm:px-6">
        <BrandMark />
        <nav aria-label="Main navigation" className="order-3 flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-muted sm:order-none sm:w-auto sm:justify-end sm:gap-x-5">
          <a href="/#films" className="py-1 hover:text-fg">Films</a>
          <a href="/buyer" className="py-1 font-semibold text-fg hover:text-accent">Buyer dashboard</a>
          <a href="/services" className="py-1 hover:text-fg">Services</a>
          <a href="/pricing" className="py-1 hover:text-fg">Pricing</a>
          <a href="/pricing#partners" className="py-1 hover:text-fg">Partners</a>
          <Link to="/login" className="py-1 hover:text-fg">Sign in</Link>
          <Link to="/signup" className="inline-flex min-h-9 items-center rounded-full bg-fg px-4 font-semibold text-bg hover:opacity-90">Create account</Link>
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-line px-5 py-10 text-sm text-muted sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 sm:flex-row">
        <div className="flex flex-col items-center gap-2 sm:items-start">
          <BrandMark />
          <p>© 2026 StreamVista OPC Pvt Ltd.</p>
        </div>
        <nav aria-label="Footer links" className="flex flex-wrap justify-center gap-x-6 gap-y-2">
          <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="hover:text-fg">Crayons Loop ↗</a>
          <a href="/services" className="hover:text-fg">Services</a>
          <a href="/pricing" className="hover:text-fg">Pricing</a>
          <a href="/pricing#partners" className="hover:text-fg">Partners</a>
          <Link to="/privacy" className="hover:text-fg">Privacy</Link>
          <Link to="/terms" className="hover:text-fg">Terms</Link>
          <Link to="/contact" className="hover:text-fg">Contact</Link>
        </nav>
      </div>
    </footer>
  );
}

export function PublicShell({ eyebrow, title, intro, bare = false, children }: {
  eyebrow?: string; title?: string; intro?: string; bare?: boolean; children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-white text-fg antialiased">
      <PublicHeader />
      {bare ? (
        <main>{children}</main>
      ) : (
        <main className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
          {eyebrow ? <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{eyebrow}</p> : null}
          {title ? <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1> : null}
          {intro ? <p className="mt-4 max-w-2xl leading-7 text-muted">{intro}</p> : null}
          {children}
        </main>
      )}
      <PublicFooter />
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

// /services has one job: sell the next step. Two priced actions up top
// (Story fee, free Finished Film), then every quote service as one compact
// row — no pricing-policy block, no repeated "Quote on enquiry" badges, no
// buyer/investor sections (those live on /pricing and /for-buyers). The
// honest terms are stated once, in one short line at the bottom.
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
  const products = REVENUE_PRODUCTS.filter((p) => p.audiences.includes("creator"));
  const finishedFilm = products.find((p) => p.priceStatus === "free_submission");
  const serviceProducts = products.filter((p) =>
    p.priceStatus !== "free_submission" &&
    p.code !== "priority_review" &&
    p.code !== "featured_listing"
  );
  const categories = [
    {
      code: "equipment-rentals",
      name: "Production Equipment Rentals",
      description: "Cameras, lenses, lighting, grip and production accessories. Availability and rental terms are confirmed before booking.",
      products: [] as typeof serviceProducts,
    },
    {
      code: "dit-on-set",
      name: "DIT & On-set Services",
      description: "On-set DIT support, camera-card ingest, checksum verification and backup workflows.",
      products: serviceProducts.filter((p) => p.code === "dit_ingest"),
    },
    {
      code: "cloud-storage",
      name: "Cloud Storage",
      description: "Primary Vault, Recovery Vault and proxy storage for production media.",
      products: serviceProducts.filter((p) => p.code === "storage_plan"),
    },
    {
      code: "post-production",
      name: "Post-production",
      description: "Editing, DI / colour, sound, subtitles, dubbing and mastering workflows.",
      products: serviceProducts.filter((p) => ["subtitles", "dubbing", "mastering_streaming_copy", "post_production"].includes(p.code)),
    },
    {
      code: "qc-delivery",
      name: "QC & Delivery",
      description: "Technical QC reports, artwork preparation, mastering checks and authorised OTT delivery.",
      products: serviceProducts.filter((p) => ["qc_report", "poster_artwork", "delivery_package"].includes(p.code)),
    },
    {
      code: "production-investment",
      name: "Production & Investment Support",
      description: "Production management, budgeting support and a separate Film Project Funding & Investor Connect enquiry. Funding and returns are never guaranteed.",
      products: [] as typeof serviceProducts,
    },
  ];
  return (
    <>
      <section aria-label="Start here" className="mt-10 grid gap-4 sm:grid-cols-2">
        <article className="flex flex-col rounded-3xl border border-accent/40 bg-surface p-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">{storyFeeQ.data.feeLabel} / submission · fixed price</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Story / Concept submission</h2>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">One payment, one submission credit. We review it, then share it privately with buyers.</p>
          <Link to="/signup" search={{ role: "creator" }} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-fg px-5 text-sm font-semibold text-bg hover:opacity-90">
            Submit a story
          </Link>
        </article>
        {finishedFilm ? (
          <article className="flex flex-col rounded-3xl border border-line bg-surface p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">Free submission</p>
            <h2 className="mt-2 font-display text-xl font-semibold">Finished Film submission</h2>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">Submit your film for review. QC, Legal, rights and publication decisions remain independent.</p>
            <Link to="/signup" search={{ role: "creator" }} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">
              Submit a film
            </Link>
          </article>
        ) : null}
      </section>

      <section aria-label="Services by category" className="mt-12">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-2xl font-semibold">Services</h2>
          <p className="text-sm font-medium text-muted">Request a quotation · no payment to enquire</p>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {categories.map((category) => (
            <article key={category.code} className="rounded-3xl border border-line bg-surface p-5 sm:p-6">
              <h3 className="font-display text-lg font-semibold">{category.name}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{category.description}</p>
              {category.products.length ? (
                <ul className="mt-4 space-y-3 border-t border-line pt-4">
                  {category.products.map((product) => (
                    <li key={product.code} className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">{product.name}</p>
                        <p className="mt-0.5 text-xs leading-5 text-muted">{product.benefit}</p>
                      </div>
                      <Link to="/contact" search={{ product: product.code }} className="inline-flex min-h-10 shrink-0 items-center rounded-full border border-line-strong px-4 text-xs font-semibold hover:border-accent hover:text-accent">
                        Request a quote
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              {category.code === "production-investment" ? (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                  <Link to="/contact" search={{ service: "production-support" }} className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-xs font-semibold hover:border-accent hover:text-accent">Production support enquiry</Link>
                  <Link to="/contact" search={{ audience: "investor" }} className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-xs font-semibold hover:border-accent hover:text-accent">Film Project Funding & Investor Connect</Link>
                </div>
              ) : (
                <Link to="/contact" search={{ service: category.code }} className="mt-4 inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-xs font-semibold hover:border-accent hover:text-accent">
                  Request a quotation
                </Link>
              )}
            </article>
          ))}
        </div>
      </section>

      <p className="mt-8 max-w-3xl text-sm leading-6 text-muted">
        Every quotation is confirmed in writing before payment. A service payment never buys QC, Legal, rights or publication approval.
      </p>
      <p className="mt-3 text-sm text-muted">
        Buying films? <a href="/buyer" className="font-semibold text-accent hover:underline">Open buyer dashboard →</a>
        {" · "}Investing or partnering? <a href="/pricing#partners" className="font-semibold text-accent hover:underline">See pricing &amp; partners →</a>
      </p>
    </>
  );
}

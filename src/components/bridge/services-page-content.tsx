import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PublicShell } from "@/components/bridge/public-catalogue";
import { REVENUE_PRODUCTS } from "@/lib/bridge/revenue-catalog";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

const creatorServices = REVENUE_PRODUCTS.filter(
  (product) => product.audiences.includes("creator") && product.priceStatus !== "free_submission",
);

function QuoteLink({ product, children = "Request quote" }: { product: string; children?: string }) {
  return (
    <Link
      to="/contact"
      search={{ product }}
      className="mt-5 inline-flex min-h-11 items-center justify-center self-start rounded-full border border-line-strong px-5 text-sm font-semibold transition hover:border-accent hover:text-accent"
    >
      {children}
    </Link>
  );
}

export function ServicesPageContent() {
  const storyFee = useQuery({
    queryKey: ["public-story-fee"],
    queryFn: () => getPublicStoryConceptFee(),
    initialData: { feePaise: 99900, feeLabel: "₹999", currency: "INR" },
    initialDataUpdatedAt: 0,
    retry: 1,
  });

  return (
    <PublicShell
      eyebrow="Crayons Bridge · Media services"
      title="Services, priced honestly."
      intro="Every service is scoped to your film and quoted before you pay anything — no surprises. Enquiring is free; you approve the quote before any payment."
    >
      <section aria-label="Service categories" className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-3xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">{storyFee.data.feeLabel} / submission</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Story / Concept</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Fixed price. One payment, one submission credit.</p>
          <Link to="/submit-concept" className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Submit a story →</Link>
        </article>
        <article className="rounded-3xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Free</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Finished Film submission</h2>
          <p className="mt-2 text-sm leading-6 text-muted">No submission fee. Independent QC, Legal and rights review still applies.</p>
          <Link to="/contact" search={{ product: "finished_film_submission" }} className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Read submission requirements →</Link>
        </article>
        <article className="rounded-3xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Quote first</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Media services</h2>
          <p className="mt-2 text-sm leading-6 text-muted">No charge to enquire. You see and approve the scoped quote before any payment.</p>
          <a href="#for-creators" className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Explore services →</a>
        </article>
        <article className="rounded-3xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">No access fee</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Buyers &amp; Investors</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Reviewed access to the private catalogue and mapped opportunities.</p>
          <a href="#for-buyers" className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Access information →</a>
        </article>
      </section>

      <nav aria-label="Services page sections" className="mt-8 flex flex-wrap gap-3 text-sm font-semibold">
        <a href="#for-creators" className="rounded-full border border-line px-4 py-2 hover:border-accent">For filmmakers &amp; studios</a>
        <a href="#for-buyers" className="rounded-full border border-line px-4 py-2 hover:border-accent">For buyers</a>
        <a href="#for-investors" className="rounded-full border border-line px-4 py-2 hover:border-accent">For investors</a>
      </nav>

      <section id="for-creators" aria-labelledby="creator-services-heading" className="mt-14 scroll-mt-24">
        <h2 id="creator-services-heading" className="font-display text-2xl font-semibold">For filmmakers &amp; studios</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">From set to screen — scoped per project, quote before you pay anything.</p>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <article className="flex flex-col rounded-3xl border border-line bg-surface p-5">
            <p className="text-xs font-semibold text-accent">{storyFee.data.feeLabel} / submission · fixed price</p>
            <h3 className="mt-2 font-display text-lg font-semibold">Story / Concept submission</h3>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">One payment, one submission credit. Reviewed, then mapped privately to buyers. The fee does not transfer any rights.</p>
            <Link to="/submit-concept" className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Submit a story →</Link>
          </article>
          <article className="flex flex-col rounded-3xl border border-line bg-surface p-5">
            <p className="text-xs font-semibold text-accent">Free submission · review-based</p>
            <h3 className="mt-2 font-display text-lg font-semibold">Finished Film submission</h3>
            <p className="mt-2 flex-1 text-sm leading-6 text-muted">Submit a finished film for independent review. Submission has no fee; QC, Legal, rights and publication decisions remain separate.</p>
            <Link to="/contact" search={{ product: "finished_film_submission" }} className="mt-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Read submission requirements →</Link>
          </article>
          {creatorServices.map((product) => (
            <article key={product.code} className="flex flex-col rounded-3xl border border-line bg-surface p-5">
              <p className="text-xs font-semibold text-accent">Quote on enquiry</p>
              <h3 className="mt-2 font-display text-lg font-semibold">{product.code === "priority_review" ? "Priority administrative handling" : product.name}</h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-muted">
                {product.code === "priority_review"
                  ? "A dated administrative status update. Payment never changes QC or Legal review priority, decision or outcome."
                  : product.code === "subtitles"
                    ? "Subtitle creation/localisation per language, timed and checked."
                    : product.code === "dubbing"
                      ? "Language dubbing scoped, coordinated and QC-checked for delivery."
                      : product.code === "delivery_package"
                        ? "OTT/buyer delivery package prepared to destination specifications. Delivery remains gated by authorization."
                        : product.code === "storage_plan"
                          ? "Master and asset cloud storage with separately verified Primary and Recovery copies. Plan sized to your library."
                          : product.code === "dit_ingest"
                            ? "On-set camera-card ingest with manifest, checksum verification and separate Primary/Recovery verification."
                            : product.benefit}
              </p>
              {product.stages ? (
                <ol aria-label="Post-production workflow stages" className="mt-3 flex flex-wrap gap-1.5">
                  {product.stages.map((stage) => <li key={stage} className="rounded-full border border-line px-2 py-1 text-[11px] text-muted">{stage}</li>)}
                </ol>
              ) : null}
              <QuoteLink product={product.code} />
            </article>
          ))}
        </div>
      </section>

      <section id="for-buyers" aria-labelledby="buyer-services-heading" className="mt-14 scroll-mt-24">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Access review required</p>
        <h2 id="buyer-services-heading" className="mt-2 font-display text-2xl font-semibold">For buyers</h2>
        <article className="mt-5 max-w-3xl rounded-3xl border border-line bg-surface p-6">
          <h3 className="font-display text-xl font-semibold">Buyer access</h3>
          <p className="mt-2 text-sm leading-6 text-muted">Private catalogue access, mapped titles and licensing enquiries after account and access review. No access fee is charged by this listing.</p>
          <QuoteLink product="buyer_access_plus">Request access review</QuoteLink>
        </article>
      </section>

      <section id="for-investors" aria-labelledby="investor-services-heading" className="mt-14 scroll-mt-24">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Access review required</p>
        <h2 id="investor-services-heading" className="mt-2 font-display text-2xl font-semibold">For investors</h2>
        <article className="mt-5 max-w-3xl rounded-3xl border border-line bg-surface p-6">
          <h3 className="font-display text-xl font-semibold">Investor access</h3>
          <p className="mt-2 text-sm leading-6 text-muted">Private investment opportunities mapped to your account after review. No access fee or investment return is promised by this listing.</p>
          <QuoteLink product="investor_access">Request access review</QuoteLink>
        </article>
      </section>
    </PublicShell>
  );
}

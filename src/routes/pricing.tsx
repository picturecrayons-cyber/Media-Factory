import { createFileRoute, Link } from "@tanstack/react-router";
import { PublicShell } from "@/components/bridge/public-catalogue";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/pricing")({
  head: () => ({ meta: [
    { title: "Pricing | Crayons Bridge" },
    { name: "description", content: "Free creator account and finished-film submission. Story / Concept curation ₹1,499 + applicable GST. Media services by quotation." },
  ] }),
  loader: () => getPublicStoryConceptFee(),
  component: Pricing,
});

function Pricing() {
  const fee = Route.useLoaderData();
  return (
    <PublicShell
      eyebrow="Crayons Bridge · Pricing"
      title="Clear pricing. No surprises."
      intro="Creator accounts are free. Pay only for the services you choose; media services are quoted before any commitment."
    >
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <p className="text-sm font-semibold text-accent">Free</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Creator Account</h2>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">Create your Bridge account and manage your submissions without a membership fee.</p>
        </article>
        <article className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <p className="text-sm font-semibold text-accent">{fee.feeLabel} + GST</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Story / Concept</h2>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">Introductory curation fee per submission. GST is added only after the applicable tax treatment is verified.</p>
          <a href="/signup" className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">Submit a story</a>
        </article>
        <article className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <p className="text-sm font-semibold text-accent">Free submission</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Finished Film</h2>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">Initial film submission is free and review-based. Optional services are quoted separately.</p>
          <a href="/signup" className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">Submit a film</a>
        </article>
        <article className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <p className="text-sm font-semibold text-accent">Custom quotation</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Media Services</h2>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">Storage, DIT, mastering, QC, subtitles, dubbing and delivery are scoped and quoted per project.</p>
          <a href="/services" className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">Explore services</a>
        </article>
      </div>
      <p className="mt-8 text-sm text-muted">
        Something else? <Link to="/contact" className="font-semibold text-accent">Talk to Bridge →</Link>
      </p>
    </PublicShell>
  );
}

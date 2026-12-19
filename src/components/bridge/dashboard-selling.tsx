import { Link } from "@tanstack/react-router";

// Selling-first dashboard home sections (Abijith, 2026-12-19): products
// with prices get maximum attention on landing; management links move to a
// compact secondary list below. Honest pricing only — the Story fee comes
// from the server access payload, film submission is review-based (no fee
// in code), and media services are quote-on-enquiry (no price list in code).

export type StorySellingState = {
  enabled: boolean;
  feeLabel: string;
  creditsAvailable: number;
} | undefined;

function PriceBadge({ children, tone = "accent" }: { children: React.ReactNode; tone?: "accent" | "muted" }) {
  return (
    <span
      className={
        tone === "accent"
          ? "rounded-full bg-accent px-3 py-1 text-sm font-bold text-accent-fg"
          : "rounded-full border border-line px-3 py-1 text-sm font-semibold text-muted"
      }
    >
      {children}
    </span>
  );
}

const cardClass =
  "flex min-h-44 flex-col rounded-2xl border border-line bg-surface p-5 transition hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const ctaClass =
  "mt-4 inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg";
const ctaOutlineClass =
  "mt-4 inline-flex min-h-11 items-center justify-center rounded-full border border-line px-5 text-sm font-semibold hover:border-accent";

export function SellingHero({ story, studio = false }: { story?: StorySellingState; studio?: boolean }) {
  // Server-authoritative fee only; no hardcoded amount (env override safe).
  const feeLabel = story?.feeLabel;
  const storyCta = !story
    ? "View Story / Concept"
    : !story.enabled
      ? "Coming soon — see details"
      : story.creditsAvailable > 0
        ? "Submit your story"
        : `Pay ${feeLabel} & submit`;
  return (
    <section aria-label="Start here" className="mb-6">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="font-display text-xl font-semibold">Start here</h2>
        <p className="text-xs text-muted">Prices shown up front. No surprises.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Link to="/submit-film" className={cardClass}>
          <span className="flex items-start justify-between gap-3">
            <strong className="font-display text-lg">Submit Finished Film</strong>
            <PriceBadge tone="muted">Review-based</PriceBadge>
          </span>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            One clean submission to Super Admin. After review and agreement, your film can go to
            Crayons Loop (public), Buyers and Investors (private listings).
          </p>
          <span className={ctaClass}>Submit a film →</span>
        </Link>

        <Link to="/submit-concept" className={cardClass}>
          <span className="flex items-start justify-between gap-3">
            <strong className="font-display text-lg">Story / Concept</strong>
            <PriceBadge>{studio ? "Studio included" : feeLabel ? `${feeLabel} / submission` : "Per submission"}</PriceBadge>
          </span>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            {studio
              ? "Submit a story or concept for internal curation as part of your studio workspace."
              : !story
                ? "Submit a story or concept for Bridge review."
                : !story.enabled
                  ? `Launching soon for creator accounts at ${feeLabel} per submission — one payment, one submission credit.`
                  : story.creditsAvailable > 0
                    ? `${story.creditsAvailable} submission credit${story.creditsAvailable === 1 ? "" : "s"} available — ready when you are.`
                    : `One payment of ${feeLabel} gives one submission credit, used only when you submit.`}
          </p>
          <span className={story && !story.enabled && !studio ? ctaOutlineClass : ctaClass}>{studio ? "Submit a concept →" : storyCta}</span>
        </Link>

        <Link to="/contact" className={`${cardClass} sm:col-span-2 lg:col-span-1`}>
          <span className="flex items-start justify-between gap-3">
            <strong className="font-display text-lg">Media Services</strong>
            <PriceBadge tone="muted">Quote on enquiry</PriceBadge>
          </span>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            Master &amp; artwork, technical QC review, subtitles &amp; dubbing, delivery and storage —
            scoped and priced per project.
          </p>
          <span className={ctaOutlineClass}>Enquire about services →</span>
        </Link>
      </div>
    </section>
  );
}

export type ManageItem = {
  title: string;
  description: string;
  to?: "/deliveries" | "/account";
  action?: () => void;
};

export function ManageList({ items, label }: { items: ManageItem[]; label: string }) {
  return (
    <section aria-label={label} className="mb-6">
      <h2 className="mb-3 font-display text-base font-semibold text-muted">Manage</h2>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {items.map((item) => (
          <li key={item.title}>
            {item.to ? (
              <Link
                to={item.to}
                className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition hover:bg-accent-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>
                  <strong className="block text-sm">{item.title}</strong>
                  <span className="block text-xs text-muted">{item.description}</span>
                </span>
                <span aria-hidden="true" className="text-muted">→</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={item.action}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-accent-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>
                  <strong className="block text-sm">{item.title}</strong>
                  <span className="block text-xs text-muted">{item.description}</span>
                </span>
                <span aria-hidden="true" className="text-muted">→</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

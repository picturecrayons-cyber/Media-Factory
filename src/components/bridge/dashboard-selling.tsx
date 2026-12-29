import { Link } from "@tanstack/react-router";
import { hierarchy } from "@/components/bridge/ia-clarity";

// Creator-facing products. Film metadata and media storage are separate;
// Story / Concept pricing and credit availability remain server-authoritative.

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
          ? "inline-flex max-w-full items-center rounded-full border border-accent/50 px-3 py-1 text-xs font-bold leading-5 text-accent"
          : "inline-flex max-w-full items-center rounded-full border border-line px-3 py-1 text-xs font-semibold leading-5 text-muted"
      }
    >
      {children}
    </span>
  );
}

const cardClass =
  "group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-accent hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-6";
const ctaClass =
  "mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-fg px-5 py-3 text-sm font-semibold text-bg transition group-hover:bg-accent group-hover:text-white sm:w-auto";
const outlineCtaClass =
  "mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-line-strong px-5 py-3 text-sm font-semibold text-fg transition group-hover:border-accent group-hover:text-accent sm:w-auto";

export function SellingHero({ story, storyLoading = false, storyError = false, onStoryRetry }: { story?: StorySellingState; storyLoading?: boolean; storyError?: boolean; onStoryRetry?: () => void }) {
  // Server-authoritative fee only; never hardcode the payment amount.
  const feeLabel = story?.feeLabel;
  const storyCta = !story
    ? "View submission details"
    : !story.enabled
      ? "View submission details"
      : story.creditsAvailable > 0
        ? "Use submission credit"
        : `Pay ${feeLabel} & submit`;

  return (
    <section aria-label="Bridge products" className="mb-7">
      <div className="mb-4">
        <p className={hierarchy.label}>BRIDGE PRODUCTS</p>
        <h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">Choose a product</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Start with a film submission or send a new story idea. Each product has its own workflow.
        </p>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 md:gap-5">
        <Link to="/submit-film" className={cardClass}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <span className="inline-flex min-h-10 items-center rounded-xl bg-accent-soft px-3 text-xs font-bold uppercase tracking-wide text-accent">
              Film distribution
            </span>
            <PriceBadge tone="muted">Metadata first</PriceBadge>
          </div>
          <div className="mt-5">
            <h3 className="font-display text-xl font-semibold sm:text-2xl">Submit Finished Film</h3>
            <p className="mt-3 text-sm leading-6 text-muted">
              Create your film record and submit its metadata first. Purchase a storage plan before
              uploading the master, trailer, artwork or supporting documents. Rights and publication
              approvals remain separate.
            </p>
          </div>
          <span className="mt-auto pt-2">
            <span className={ctaClass}>Create film record <span aria-hidden="true" className="ml-2">→</span></span>
          </span>
        </Link>

        <Link to="/submit-concept" className={cardClass}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <span className="inline-flex min-h-10 items-center rounded-xl bg-accent-soft px-3 text-xs font-bold uppercase tracking-wide text-accent">
              Development & pitching
            </span>
            <PriceBadge>{story?.creditsAvailable ? "Credit available" : feeLabel ? `${feeLabel} / submission` : storyLoading ? "Loading price…" : "Price shown before payment"}</PriceBadge>
          </div>
          <div className="mt-5">
            <h3 className="font-display text-xl font-semibold sm:text-2xl">Submit Story / Concept</h3>
            <p className="mt-3 text-sm leading-6 text-muted">
              {storyError
                ? "Price could not be loaded just now. Open the product to see the current price before paying."
                : !story
                  ? "Submit a story or concept for Bridge review."
                  : !story.enabled
                    ? `Launching soon for creator accounts at ${feeLabel} per submission.`
                    : story.creditsAvailable > 0
                      ? `${story.creditsAvailable} submission credit${story.creditsAvailable === 1 ? "" : "s"} available. Use a credit when you submit.`
                      : `One payment of ${feeLabel} gives one submission credit, used only when you submit.`}
            </p>
          </div>
          <span className="mt-auto pt-2">
            <span className={story && !story.enabled ? outlineCtaClass : ctaClass}>
              {storyCta} <span aria-hidden="true" className="ml-2">→</span>
            </span>
          </span>
        </Link>
      </div>

      {storyError && onStoryRetry ? (
        <button type="button" onClick={onStoryRetry} className="mt-3 min-h-10 text-sm font-semibold text-accent underline-offset-4 hover:underline">
          Retry loading the story price
        </button>
      ) : null}
    </section>
  );
}

export type ManageItem = {
  title: string;
  description: string;
  to?: "/deliveries" | "/account" | "/contact" | "/media-storage";
  action?: () => void;
};

export function ManageList({ items, label }: { items: ManageItem[]; label: string }) {
  return (
    <section aria-label={label} className="mb-6">
      <p className={`mb-1 ${hierarchy.label}`}>YOUR WORKSPACE</p>
      <p className={`mb-3 ${hierarchy.caption}`}>Your films, submissions, storage and account.</p>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {items.map((item) => (
          <li key={item.title}>
            {item.to ? (
              <Link
                to={item.to}
                className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition hover:bg-accent-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="min-w-0">
                  <strong className="block text-sm">{item.title}</strong>
                  <span className="block text-xs text-muted">{item.description}</span>
                </span>
                <span aria-hidden="true" className="shrink-0 text-muted">→</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={item.action}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-accent-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="min-w-0">
                  <strong className="block text-sm">{item.title}</strong>
                  <span className="block text-xs text-muted">{item.description}</span>
                </span>
                <span aria-hidden="true" className="shrink-0 text-muted">→</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

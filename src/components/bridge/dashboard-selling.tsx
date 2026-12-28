import { Link } from "@tanstack/react-router";
import { hierarchy } from "@/components/bridge/ia-clarity";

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
          ? "rounded-full border border-accent/50 px-3 py-1 text-sm font-bold text-accent"
          : "rounded-full border border-line px-3 py-1 text-sm font-semibold text-muted"
      }
    >
      {children}
    </span>
  );
}

const cardClass =
  "flex min-h-32 flex-col rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
// Choice cards are secondary: the screen's one filled primary is the
// "Do this next" button above them.
const ctaClass = `mt-4 ${hierarchy.secondary}`;
const ctaOutlineClass = ctaClass;

export function SellingHero({ story, studio = false, storyLoading = false, storyError = false, onStoryRetry }: { story?: StorySellingState; studio?: boolean; storyLoading?: boolean; storyError?: boolean; onStoryRetry?: () => void }) {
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
      <div className="mb-3">
        <p className={hierarchy.label}>2 · Choose one</p>
        <h2 className="mt-0.5 font-display text-xl font-semibold">What do you want to do?</h2>
        <p className={hierarchy.caption}>Pick one. Prices are shown before you start.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link to="/submit-film" className={cardClass}>
          <span className="flex items-start justify-between gap-3">
            <strong className="font-display text-lg">Submit Finished Film</strong>
            <PriceBadge tone="muted">Review-based</PriceBadge>
          </span>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            One clean submission, no submission fee. After review and agreement: Crayons Loop
            public, buyers and investors private — one title, three earning channels.
          </p>
          <span className={ctaClass}>Submit Finished Film →</span>
        </Link>

        <Link to="/submit-concept" className={cardClass}>
          <span className="flex items-start justify-between gap-3">
            <strong className="font-display text-lg">Story / Concept</strong>
            <PriceBadge>{studio && story ? "Studio included" : feeLabel ? `${feeLabel} / submission` : storyLoading ? "Loading price…" : "Per submission"}</PriceBadge>
          </span>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            {storyError
              ? "Price could not be loaded just now — retry, or open Story / Concept to see it before paying."
              : studio && story
              ? "Submit a story or concept as part of your studio workspace."
              : !story
                ? "Submit a story or concept for Bridge review."
                : !story.enabled
                  ? `Launching soon for creator accounts at ${feeLabel} per submission — one payment, one submission credit.`
                  : story.creditsAvailable > 0
                    ? `${story.creditsAvailable} submission credit${story.creditsAvailable === 1 ? "" : "s"} available — ready when you are.`
                    : `One payment of ${feeLabel} gives one submission credit, used only when you submit.`}
          </p>
          <span className={story && !story.enabled && !studio ? ctaOutlineClass : ctaClass}>{studio && story ? "Submit Story / Concept →" : storyCta}</span>
        </Link>

        <a href="#services" className={cardClass}>
          <span className="flex items-start justify-between gap-3">
            <strong className="font-display text-lg">Media Services &amp; Add-ons</strong>
            <PriceBadge tone="muted">Quote on enquiry</PriceBadge>
          </span>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            Mastering &amp; streaming copy, cloud storage, DIT Agent, post-production, QC,
            subtitles, poster help and delivery packages — request a quote in one click below.
          </p>
          <span className={ctaClass}>See services &amp; prices →</span>
        </a>
      </div>
      {storyError && onStoryRetry ? (
        <button type="button" onClick={onStoryRetry} className="mt-3 text-sm font-semibold text-accent underline-offset-4 hover:underline">
          Retry loading the story price
        </button>
      ) : null}
    </section>
  );
}

export type ManageItem = {
  title: string;
  description: string;
  to?: "/deliveries" | "/account" | "/contact";
  action?: () => void;
};

export function ManageList({ items, label }: { items: ManageItem[]; label: string }) {
  return (
    <section aria-label={label} className="mb-6">
      <p className={`mb-1 ${hierarchy.label}`}>3 · Manage</p>
      <p className={`mb-3 ${hierarchy.caption}`}>Your films, submissions and account.</p>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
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

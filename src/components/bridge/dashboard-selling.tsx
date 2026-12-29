import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { hierarchy } from "@/components/bridge/ia-clarity";

// Separate, prominent film and Story / Concept actions. Film metadata can
// be created first; media uploads require a separately purchased storage
// entitlement. Story pricing remains server-authoritative.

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

const cardBaseClass =
  "group flex min-h-0 flex-col rounded-2xl border p-4 transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const filmCardClass = `${cardBaseClass} border-line bg-surface hover:border-accent`;
const storyCardClass = `${cardBaseClass} border-line bg-surface hover:border-accent`;
const ctaClass =
  "mt-5 inline-flex min-h-11 items-center justify-center self-start rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg transition group-hover:opacity-90";
const ctaOutlineClass =
  "mt-5 inline-flex min-h-11 items-center justify-center self-start rounded-full border border-line-strong bg-surface px-5 py-2.5 text-sm font-semibold text-fg transition group-hover:border-accent";

export function SellingHero({ story, storyLoading = false, storyError = false, onStoryRetry }: { story?: StorySellingState; storyLoading?: boolean; storyError?: boolean; onStoryRetry?: () => void }) {
  // Server-authoritative fee only; no hardcoded amount (env override safe).
  const feeLabel = story?.feeLabel;
  const storyCta = !story
    ? "View submission details"
    : !story.enabled
      ? "View submission details"
      : story.creditsAvailable > 0
        ? "Submit Story / Concept"
        : `Pay ${feeLabel} & submit`;
  return (
    <section aria-label="Start here" className="mb-5">
      <div className="mb-3">
        <h2 className="font-display text-xl font-semibold">What would you like to do?</h2>
        <p className="mt-1 text-sm text-muted">Choose one option to get started.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Link to="/submit-film" className={filmCardClass}>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Finished film</span>
            <PriceBadge tone="muted">Metadata first</PriceBadge>
          </div>
          <strong className="mt-2 font-display text-lg">Submit a finished film</strong>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            Add your film details first. Choose storage before uploading the master and other files.
          </p>
          <span className={ctaClass}>Create film record <span aria-hidden="true" className="ml-2">→</span></span>
        </Link>

        <Link to="/submit-concept" className={storyCardClass}>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Story or concept</span>
            <PriceBadge>{story?.creditsAvailable ? "Credit available" : feeLabel ? `${feeLabel} / submission` : storyLoading ? "Loading price…" : "Price shown before payment"}</PriceBadge>
          </div>
          <strong className="mt-2 font-display text-lg">Submit a story or concept</strong>
          <p className="mt-2 flex-1 text-sm leading-6 text-muted">
            {storyError
              ? "Price could not be loaded just now — retry, or open the submission page to see it before paying."
              : !story
                ? "Submit a story or concept for Bridge review."
                : !story.enabled
                  ? `Launching soon at ${feeLabel} per submission. One payment gives one submission credit.`
                  : story.creditsAvailable > 0
                    ? `${story.creditsAvailable} submission credit${story.creditsAvailable === 1 ? "" : "s"} available — ready when you are.`
                    : `Pay ${feeLabel} once to receive one submission credit. It is used when you submit.`}
          </p>
          <span className={story && !story.enabled ? ctaOutlineClass : ctaClass}>
            {storyCta} <span aria-hidden="true" className="ml-2">→</span>
          </span>
        </Link>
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
  icon?: ReactNode;
  to?: "/deliveries" | "/account" | "/contact" | "/media-storage";
  action?: () => void;
};

export function ManageList({ items, label }: { items: ManageItem[]; label: string }) {
  return (
    <section aria-label={label} className="mb-6">
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {items.map((item) => (
          <li key={item.title}>
            {item.to ? (
              <Link
                to={item.to}
                className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition hover:bg-accent-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="flex min-w-0 items-center gap-3">
                  {item.icon ? <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">{item.icon}</span> : null}
                  <span className="min-w-0">
                    <strong className="block text-sm">{item.title}</strong>
                    <span className="block text-xs text-muted">{item.description}</span>
                  </span>
                </span>
                <span aria-hidden="true" className="text-muted">→</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={item.action}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-accent-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="flex min-w-0 items-center gap-3">
                  {item.icon ? <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">{item.icon}</span> : null}
                  <span className="min-w-0">
                    <strong className="block text-sm">{item.title}</strong>
                    <span className="block text-xs text-muted">{item.description}</span>
                  </span>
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

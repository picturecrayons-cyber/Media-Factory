import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  FEATURED_TITLES,
  UNKNOWN_FEATURED_STATE,
  featuredTitleBadge,
  featuredTitleMeta,
  type FeaturedTitle,
} from "@/lib/bridge/featured-titles";
import { getFeaturedTitleStates } from "@/lib/bridge/featured-titles-state";

const AUTO_ADVANCE_MS = 6000;

function PosterArt({
  title,
  eager,
  className,
}: {
  title: FeaturedTitle;
  eager?: boolean;
  className: string;
}) {
  if (title.posterPath) {
    return (
      <img
        src={title.posterPath}
        alt={`${title.title} poster`}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={className}
      />
    );
  }
  // Designed placeholder until a public poster asset is published.
  return (
    <div
      role="img"
      aria-label={`${title.title} poster coming soon`}
      className={`${className} grid place-items-center bg-gradient-to-br from-accent/25 via-surface to-accent/10 p-6 text-center`}
    >
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-accent">
          Crayons Bridge
        </p>
        <p className="mt-3 font-display text-2xl font-semibold leading-tight text-fg">
          {title.title}
        </p>
        <p className="mt-2 text-xs text-muted">{featuredTitleMeta(title)}</p>
      </div>
    </div>
  );
}

function Badge({ titleId, states }: { titleId: string; states: Record<string, typeof UNKNOWN_FEATURED_STATE> }) {
  const badge = featuredTitleBadge(states[titleId] ?? UNKNOWN_FEATURED_STATE);
  return (
    <span
      className={
        badge.cleared
          ? "inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white"
          : "inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white"
      }
    >
      {badge.cleared ? "✓ " : ""}
      {badge.label}
    </span>
  );
}

function LicensingCtas({ title, tabbable = true }: { title: FeaturedTitle; tabbable?: boolean }) {
  return (
    <div className="flex flex-wrap gap-3">
      <Link to="/contact" search={{ title: title.title }} tabIndex={tabbable ? undefined : -1}>
        <Button tabIndex={tabbable ? undefined : -1} className="h-11 rounded-full px-6 text-sm font-semibold">
          Licensing enquiry
        </Button>
      </Link>
      <Link to="/signup" search={{ role: "buyer" }} tabIndex={tabbable ? undefined : -1}>
        <Button tabIndex={tabbable ? undefined : -1} variant="outline" className="h-11 rounded-full px-6 text-sm font-semibold">
          Request Buyer Access
        </Button>
      </Link>
    </div>
  );
}

export function FeaturedTitlesSlider() {
  const statesQ = useQuery({
    queryKey: ["featured-title-states"],
    queryFn: () => getFeaturedTitleStates(),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const states = statesQ.data ?? {};
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchX = useRef<number | null>(null);
  const count = FEATURED_TITLES.length;

  const go = useCallback(
    (next: number) => setIndex(((next % count) + count) % count),
    [count],
  );

  useEffect(() => {
    if (paused || count < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => go(index + 1), AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [paused, index, go, count]);

  const active = FEATURED_TITLES[index];
  const activeBadge = featuredTitleBadge(states[active.titleId] ?? UNKNOWN_FEATURED_STATE);

  return (
    <section id="featured-titles" className="border-b border-line bg-surface py-14 sm:py-18">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
            Featured titles for licensing
          </p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Films buyers can enquire about today.
          </h2>
          <p className="mt-3 text-sm leading-7 text-muted">
            Submitted titles presented for OTT, broadcast and distribution licensing
            discussions. Status shown per title; availability and terms are confirmed
            during enquiry.
          </p>
        </div>

        <div
          className="relative mt-9 overflow-hidden rounded-3xl border border-line bg-white"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          onTouchStart={(e) => {
            touchX.current = e.touches[0]?.clientX ?? null;
            setPaused(true);
          }}
          onTouchEnd={(e) => {
            const start = touchX.current;
            const end = e.changedTouches[0]?.clientX;
            touchX.current = null;
            if (start == null || end == null) return;
            if (start - end > 48) go(index + 1);
            else if (end - start > 48) go(index - 1);
          }}
          aria-roledescription="carousel"
          aria-label="Featured films for licensing"
        >
          <div
            className="flex transition-transform duration-500 motion-reduce:transition-none"
            style={{ transform: `translateX(-${index * 100}%)` }}
          >
            {FEATURED_TITLES.map((title, i) => (
              <article
                key={title.slug}
                className="grid w-full shrink-0 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
                aria-hidden={i !== index}
              >
                <div className="relative aspect-[2/3] max-h-[520px] w-full overflow-hidden sm:aspect-auto sm:min-h-[440px]">
                  <PosterArt
                    title={title}
                    eager={i === 0}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                </div>
                <div className="flex flex-col justify-center gap-4 p-6 sm:p-10">
                  <Badge titleId={title.titleId} states={states} />
                  <div>
                    <h3 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                      {title.title}
                    </h3>
                    <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted">
                      {featuredTitleMeta(title)}
                    </p>
                  </div>
                  <p className="max-w-xl text-sm leading-7 text-muted">{title.synopsis}</p>
                  <p className="text-xs leading-5 text-muted">
                    {featuredTitleBadge(states[title.titleId] ?? UNKNOWN_FEATURED_STATE).detail}
                  </p>
                  <LicensingCtas title={title} tabbable={i === index} />
                </div>
              </article>
            ))}
          </div>

          <div className="absolute bottom-4 right-4 flex items-center gap-2 sm:bottom-6 sm:right-6">
            <button
              type="button"
              aria-label="Previous featured film"
              onClick={() => go(index - 1)}
              className="grid h-10 w-10 place-items-center rounded-full border border-line bg-white/95 text-sm font-semibold shadow-sm hover:bg-white"
            >
              ←
            </button>
            <button
              type="button"
              aria-label="Next featured film"
              onClick={() => go(index + 1)}
              className="grid h-10 w-10 place-items-center rounded-full border border-line bg-white/95 text-sm font-semibold shadow-sm hover:bg-white"
            >
              →
            </button>
          </div>
          <div className="absolute bottom-6 left-6 hidden gap-2 sm:flex" role="tablist" aria-label="Choose featured film">
            {FEATURED_TITLES.map((title, i) => (
              <button
                key={title.slug}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`Show ${title.title}`}
                onClick={() => go(i)}
                className={
                  i === index
                    ? "h-2.5 w-8 rounded-full bg-accent"
                    : "h-2.5 w-2.5 rounded-full bg-line-strong"
                }
              />
            ))}
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {active.title}: {activeBadge.label}
        </p>

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {FEATURED_TITLES.map((title, i) => (
            <article
              key={title.slug}
              className="flex gap-4 rounded-2xl border border-line bg-white p-4"
            >
              <button
                type="button"
                onClick={() => go(i)}
                aria-label={`Feature ${title.title} in the slider`}
                className="relative aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-xl"
              >
                <PosterArt title={title} className="absolute inset-0 h-full w-full object-cover" />
              </button>
              <div className="min-w-0">
                <h3 className="font-display text-lg font-semibold leading-snug">{title.title}</h3>
                <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {featuredTitleMeta(title)}
                </p>
                <div className="mt-2">
                  <Badge titleId={title.titleId} states={states} />
                </div>
                <Link
                  to="/contact"
                  search={{ title: title.title }}
                  className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline"
                >
                  Licensing enquiry →
                </Link>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PublicShell } from "@/components/bridge/public-catalogue";
import { Button } from "@/components/ui/button";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/")({ component: Home });

// Homepage: hero → Start here → licensing stage → distribution
// track record → services/partners → final CTA. Public rights badges
// are fail-closed: unresolved or conflicting grant/legal records are
// never presented as cleared. Distribution history below is separate
// from current licensing availability and does not grant new rights.
// Public content renders immediately (no blank
// blank first paint hiding home from crawlers/share previews);
// a signed-in visitor is still redirected to their workspace once
// the session resolves.
const FEATURED = [
  {
    title: "Jananam 1947 Pranayam Thudarunnu",
    slug: "jananam-1947-pranayam-thudarunnu",
    meta: "Malayalam · 2024 · Drama",
    poster: "/api/public/featured-poster?slug=jananam-1947-pranayam-thudarunnu&variant=vertical",
    focal: "50% 30%",
    liveOnLoop: false,
  },
  {
    title: "Pranayam 1947",
    slug: "pranayam-1947",
    meta: "Telugu · Drama",
    poster: "/api/public/featured-poster?slug=pranayam-1947&variant=vertical",
    focal: "50% 38%",
    liveOnLoop: false,
  },
  {
    title: "Malayalakkara Residency",
    slug: "malayalakkara-residency",
    meta: "Malayalam · 2014 · Comedy",
    // Verified owner artwork via the allowlisted featured-poster route,
    // vertical variant for 2:3 slots (static 480x720 posters pixelate).
    poster: "/api/public/featured-poster?slug=malayalakkara-residency&variant=vertical" as
      string | null,
    focal: "58% 42%",
    liveOnLoop: false,
  },
];

const SELECTED_CATALOGUE = ["Vaathil", "Swapna Sundari", "Anjaam Vedham", "Jamalinte Punjiri"];

function Home() {
  const { user, isPending } = useCurrentUserState();
  const storyFeeQ = useQuery({
    queryKey: ["public-story-fee"],
    queryFn: () => getPublicStoryConceptFee(),
    initialData: { feePaise: 99900, feeLabel: "₹999", currency: "INR" },
    initialDataUpdatedAt: 0,
    retry: 1,
  });
  const sessionQ = useQuery({
    queryKey: ["bridge-session", user?.id],
    queryFn: () => getBridgeSession(),
    enabled: !isPending && Boolean(user),
    retry: false,
  });

  // Signed-in visitors go to their workspace — but only once the
  // session is actually known. Pending auth never blanks the public
  // home, and a session error leaves the public home usable.
  if (user && !sessionQ.isPending) {
    if (sessionQ.data?.home) return <Navigate to={sessionQ.data.home as any} replace />;
    if (sessionQ.data && !sessionQ.data.profile) return <Navigate to="/onboarding" replace />;
  }

  const feeLabel = `${storyFeeQ.data.feeLabel} / submission`;

  return (
    <PublicShell bare>
        <section className="bg-brand-navy text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 pb-16 pt-6 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:gap-10 lg:pb-24 lg:pt-20">
            <div className="order-2 lg:order-1">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brand-cyan">
                Film &amp; IP submissions · Secure storage · Licensing · Distribution · Syndication
              </p>
              <h1 className="mt-5 font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.03em] sm:text-6xl lg:text-7xl">
                Your film &amp; IP.
                <br />
                Ready for business.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-8 text-white/70">
                Create film metadata or submit a story / concept. Purchase secure storage before
                uploading trailers, artwork, documents or masters. Bridge connects eligible rights
                holders with buyers, distributors and investors.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Link to="/submit-film">
                  <Button className="h-12 rounded-full px-7 text-base font-semibold">
                    Submit Finished Film
                  </Button>
                </Link>
                <Link to="/submit-concept">
                  <Button
                    variant="outline"
                    className="h-12 rounded-full border-white/30 bg-transparent px-7 text-base font-semibold text-white hover:bg-white/10 hover:text-white"
                  >
                    Submit Story / Concept
                  </Button>
                </Link>
                <a href="/buyer" className="inline-flex min-h-12 items-center px-3 text-sm font-semibold text-white/75 hover:text-white">
                  Buyer access ↗
                </a>
              </div>
            </div>
            <div
              className="order-1 grid grid-cols-3 gap-2.5 sm:gap-3 lg:order-2"
              aria-hidden="true"
            >
              {FEATURED.map((film, i) => (
                <div
                  key={film.title}
                  className={`bridge-poster relative aspect-[2/3] overflow-hidden rounded-2xl bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy shadow-2xl shadow-black/40 ring-1 ring-white/15 ${i === 1 ? "bridge-hero-poster-delayed lg:mt-8" : "bridge-hero-poster"}`}
                >
                  <span className="absolute inset-0 grid place-items-center p-3 text-center font-display text-sm font-semibold leading-tight text-white/80">
                    {film.title}
                  </span>
                  {film.poster ? (
                    <img
                      src={film.poster}
                      alt=""
                      width={480}
                      height={720}
                      sizes="(max-width: 640px) 33vw, 220px"
                      style={{ objectPosition: film.focal }}
                      className="absolute inset-0 block h-full w-full object-cover"
                      loading="eager"
                      fetchPriority={i === 0 ? "high" : "auto"}
                      decoding="async"
                    />
                  ) : (
                    <div className="flex aspect-[2/3] items-end bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy p-4">
                      <span className="font-display text-lg font-semibold leading-tight">
                        {film.title}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="start" className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Start here
          </h2>
          <p className="mt-2 text-muted">Prices up front. No surprises.</p>
          <div className="mt-9 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full bg-accent px-3 py-1 text-xs font-bold text-accent-fg">
                {feeLabel}
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Story / Concept</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                One payment, one submission credit. Submit an original story, script, screenplay
                or concept for Bridge review.
              </p>
              <Link to="/submit-concept" className="mt-7">
                <Button className="h-11 w-full rounded-full font-semibold">Submit Story / Concept</Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Metadata first · storage required for uploads
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Finished Film</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                Create a film record and submit its metadata. Purchase storage before uploading the
                trailer, artwork, supporting documents or master film.
              </p>
              <Link to="/submit-film" className="mt-7">
                <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                  Create film record
                </Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Paid plans · capacity based
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Secure Media Storage</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                Storage for film masters, trailers, artwork, scripts and supporting documents.
                Capacity, retention and recovery terms are confirmed before an order.
              </p>
              <a href="/media-storage" className="mt-7">
                <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                  Explore storage options
                </Button>
              </a>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Business opportunities
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Licensing &amp; Distribution</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                Explore film rights, territory licensing, distribution, syndication and IP deals.
                Publication and listing remain subject to independent approvals.
              </p>
              <a href="/film-licensing" className="mt-7">
                <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                  Explore business opportunities
                </Button>
              </a>
            </article>
          </div>
          <p className="mt-6 text-sm text-muted">
            Investor? Reviewed access, no access fee.{" "}
            <Link to="/contact" search={{ audience: "investor" }} className="font-semibold text-accent hover:underline">
              Request Investor Access →
            </Link>
          </p>
        </section>

        <section id="films" className="bg-brand-navy text-white">
          <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 lg:py-20">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brand-cyan">
                  Licensing stage · Worldwide buyers
                </p>
                <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                  Titles on the licensing stage
                </h2>
                <p className="mt-2 max-w-2xl text-white/60">
                  Rights and QC status checked title by title. A cleared badge appears only where
                  rights, legal and QC have actually cleared — every other title is open for
                  enquiry, with availability and terms confirmed in writing.
                </p>
                <ul className="mt-5 flex flex-wrap gap-2" aria-label="How Bridge licensing works">
                  {["Rights checked", "QC reviewed", "Worldwide buyers", "Terms in writing"].map(
                    (chip) => (
                      <li
                        key={chip}
                        className="rounded-full bg-white/[0.08] px-3 py-1.5 text-xs font-semibold text-white/80 ring-1 ring-white/10"
                      >
                        {chip}
                      </li>
                    ),
                  )}
                </ul>
              </div>
              <a
                href="/buyer"
                className="text-sm font-semibold text-brand-cyan hover:underline"
              >
                Open buyer dashboard →
              </a>
            </div>
            <div className="-mx-5 mt-9 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0">
              {FEATURED.map((film) => (
                <article
                  key={film.title}
                  className="bridge-card w-[82%] shrink-0 snap-center overflow-hidden rounded-3xl bg-white/[0.06] ring-1 ring-white/10 sm:w-auto"
                >
                  <a
                    href="/buyer"
                    aria-label={`Open ${film.title} in the buyer dashboard`}
                    className="block"
                  >
                    {film.poster ? (
                      <div className="relative aspect-[2/3] overflow-hidden bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy sm:aspect-[4/5]">
                        <span className="absolute inset-0 grid place-items-center p-6 text-center font-display text-2xl font-semibold leading-tight text-white/80">
                          {film.title}
                        </span>
                        <img
                          src={film.poster}
                          alt={`${film.title} poster`}
                          width={480}
                          height={720}
                          sizes="(max-width: 640px) 82vw, (max-width: 1024px) 30vw, 400px"
                          style={{ objectPosition: film.focal }}
                          className="absolute inset-0 block h-full w-full object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                      </div>
                    ) : (
                      <div className="flex aspect-[2/3] items-end bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy p-6 sm:aspect-[4/5]">
                        <span className="font-display text-3xl font-semibold leading-tight">
                          {film.title}
                        </span>
                      </div>
                    )}
                  </a>
                  <div className="p-6">
                    <h3 className="font-display text-2xl font-semibold leading-snug">
                      <a href="/buyer" className="hover:underline">
                        {film.title}
                      </a>
                    </h3>
                    <p className="mt-1 text-sm text-white/60">{film.meta}</p>
                    <span
                      className={`mt-4 inline-block rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${
                        film.liveOnLoop
                          ? "bg-emerald-400/15 text-emerald-300 ring-emerald-300/30"
                          : "bg-white/10 text-brand-sky ring-white/10"
                      }`}
                    >
                      {film.liveOnLoop
                        ? "✓ Rights cleared · QC passed · Licensing open"
                        : "Licensing enquiries open · Buyer dashboard"}
                    </span>
                    <div className="mt-5">
                      <a
                        href="/buyer"
                        className="inline-flex min-h-11 items-center rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-brand-navy transition hover:bg-brand-sky focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        Open in buyer dashboard →
                      </a>
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <div className="mt-10 rounded-2xl bg-white/[0.06] p-6 ring-1 ring-white/10 sm:p-8">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h3 className="font-display text-2xl font-semibold">
                    More titles open for buyer enquiry
                  </h3>
                  <p className="mt-1 text-sm text-white/60">
                    Availability, rights and terms confirmed during enquiry.
                  </p>
                </div>
                <a href="/buyer" className="text-sm font-semibold text-brand-cyan hover:underline">Open buyer dashboard →</a>
              </div>
              <ul className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2">
                {SELECTED_CATALOGUE.map((title) => (
                  <li key={title} className="border-b border-white/10 py-3 text-sm">
                    <a
                      href="/buyer"
                      className="flex items-center justify-between gap-3 hover:underline"
                    >
                      <span className="font-medium">{title}</span>
                      <span className="shrink-0 text-brand-cyan">Buyer dashboard →</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="distribution-track-record" className="bg-surface-secondary">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
              Selected completed distribution deals
            </p>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Distribution track record
            </h2>
            <p className="mt-3 max-w-2xl leading-7 text-muted">
              Previous distribution and broadcast-rights transactions from Crayons Pictures.
              These completed deals are shown as company track record, not as current licensing
              availability for the titles.
            </p>
            <div className="mt-8 grid gap-4 md:grid-cols-2">
              <article className="rounded-3xl border border-line bg-surface p-7">
                <h3 className="font-display text-2xl font-semibold">Kolumittayi</h3>
                <p className="mt-2 text-sm text-muted">Completed distribution</p>
                <dl className="mt-5 space-y-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2 border-b border-line pb-3">
                    <dt className="text-muted">Digital streaming rights</dt>
                    <dd className="font-semibold">Sun NXT</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-muted">Television rights</dt>
                    <dd className="font-semibold">Surya TV</dd>
                  </div>
                </dl>
              </article>
              <article className="rounded-3xl border border-line bg-surface p-7">
                <h3 className="font-display text-2xl font-semibold">Jananam 1947 Pranayam Thudarunnu</h3>
                <p className="mt-2 text-sm text-muted">Satellite television distribution</p>
                <dl className="mt-5 space-y-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-muted">Satellite television rights</dt>
                    <dd className="font-semibold">Asianet</dd>
                  </div>
                </dl>
              </article>
            </div>
            <p className="mt-5 text-xs leading-5 text-muted">
              Historical distribution information only. Any new territory, platform, window or
              licensing availability is subject to current title-specific rights verification.
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-3xl border border-line bg-surface p-7">
              <h2 className="font-display text-2xl font-semibold">Media services</h2>
              <p className="mt-2 leading-7 text-muted">
                DIT Agent, camera-card verification, catalogue preparation and authorised media
                handover — paid services scoped to the Studio and project.
              </p>
              <a href="/services" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">
                See services &amp; prices →
              </a>
            </div>
            <div className="rounded-3xl border border-line bg-surface p-7">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Bridge commercial terms</p>
              <h2 className="mt-2 font-display text-2xl font-semibold">Explore pricing &amp; partnerships</h2>
              <p className="mt-2 leading-7 text-muted">
                See submission fees, storage options, Studio service pricing, referral terms and
                territory partnership information in one place.
              </p>
              <a href="/pricing" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">
                View all pricing &amp; partnerships →
              </a>
            </div>
          </div>
          <div className="mt-14 text-center">
            <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Your stage is waiting.
            </h2>
            <Link to="/signup" className="mt-7 inline-block">
              <Button className="h-12 rounded-full px-8 text-base font-semibold">
                Create account
              </Button>
            </Link>
            <p className="mx-auto mt-5 max-w-xl text-xs leading-5 text-muted">
              Access and fulfilment are subject to eligibility, review, availability and applicable
              agreements.
            </p>
          </div>
        </section>
    </PublicShell>
  );
}

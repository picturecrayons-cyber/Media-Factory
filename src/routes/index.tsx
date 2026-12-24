import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/")({ component: Home });

// Simple, cinematic homepage. One idea per section, prices up front,
// honest badges only: featured titles are "licensing enquiries open"
// until rights/legal/QC actually clear (slider PR #1308 carries the
// live gate-state badge and can replace the featured section below).
const FEATURED = [
  {
    title: "Jananam 1947 Pranayam Thudarunnu",
    slug: "jananam-1947-pranayam-thudarunnu",
    meta: "Malayalam · 2024 · Drama",
    poster: "/api/public/featured-poster?slug=jananam-1947-pranayam-thudarunnu&variant=vertical",
    focal: "50% 30%",
    trailerAvailable: true,
  },
  {
    title: "Pranayam 1947",
    slug: "pranayam-1947",
    meta: "Telugu · Drama",
    poster: "/api/public/featured-poster?slug=pranayam-1947&variant=vertical",
    focal: "50% 38%",
    trailerAvailable: true,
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
    trailerAvailable: true,
  },
];

const SERVICES = [
  "Master & artwork",
  "Technical QC review",
  "Subtitles & dubbing",
  "Media delivery",
  "Film preparation",
];

// Flagship production services (Abijith, 2026-12-19): cloud storage and
// the DIT Agent already exist in Bridge (OCI Primary/Recovery vaults,
// Studio DIT desk); post-production is scoped per project. All three are
// quote-on-enquiry — no price is claimed until the founder sets one.
const FLAGSHIP_SERVICES = [
  {
    name: "Cloud Storage",
    service: "cloud-storage",
    line: "Your masters and assets in verified cloud vaults — Primary + Recovery copies, checksum-checked, transfer support included.",
    points: ["Primary + Recovery vault copies", "Checksum-verified", "Plan sized to your library"],
  },
  {
    name: "DIT Agent",
    service: "dit-agent",
    line: "On-set ingest handled properly: camera-card manifest, verified copies and DIT sign-off before any card is cleared.",
    points: ["Camera-card manifest", "Checksum-verified backup", "DIT sign-off record"],
  },
  {
    name: "Mastering & Streaming Copy",
    service: "mastering",
    line: "Heavy masters prepared into smooth streaming copies for Loop and OTT — quality-checked before release.",
    points: ["Streaming-ready copy", "QC before release", "Loop + OTT delivery"],
  },
  {
    name: "Post-production Workflow",
    service: "post-production",
    line: "Edit, DI/colour, sound, subtitles, QC and delivery as one tracked pipeline — status visible in your dashboard.",
    points: ["Edit → DI → Sound → Subtitles", "QC before delivery", "Stage status in dashboard"],
  },
] as const;

const WORKSPACES = [
  { label: "Creator", line: "Filmmakers & rights owners", role: "creator" },
  { label: "Studio", line: "Production houses", role: "studio" },
  { label: "Buyer", line: "OTT & acquisition teams", role: "buyer" },
] as const;

function Home() {
  const { user, isPending } = useCurrentUserState();
  const storyFeeQ = useQuery({
    queryKey: ["public-story-fee"],
    queryFn: () => getPublicStoryConceptFee(),
    retry: 1,
  });
  const sessionQ = useQuery({
    queryKey: ["bridge-session", user?.id],
    queryFn: () => getBridgeSession(),
    enabled: !isPending && Boolean(user),
    retry: false,
  });

  if (isPending || (user && sessionQ.isPending)) {
    return (
      <main className="grid min-h-screen place-items-center bg-bg p-6">
        <p className="text-sm text-muted">Opening workspace…</p>
      </main>
    );
  }
  if (user) {
    if (sessionQ.data?.home) return <Navigate to={sessionQ.data.home as any} replace />;
    if (!sessionQ.data?.profile) return <Navigate to="/onboarding" replace />;
  }

  const feeLabel = storyFeeQ.data ? `${storyFeeQ.data.feeLabel} / submission` : "Per submission";

  return (
    <div className="min-h-screen bg-white text-fg antialiased selection:bg-accent/20">
      <header className="sticky top-0 z-50 border-b border-line bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-5 px-5 py-3.5 sm:px-6">
          <BrandMark />
          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-6 text-sm font-medium text-muted md:flex"
          >
            <a href="#films" className="hover:text-fg">
              Films
            </a>
            <a href="#start" className="hover:text-fg">
              Start
            </a>
            <a href="#production" className="hover:text-fg">
              Production
            </a>
            <a href="/services" className="hover:text-fg">
              Services
            </a>
            <a href="/pricing" className="hover:text-fg">
              Pricing
            </a>
            <Link to="/film-licensing" className="hover:text-fg">
              Licensing
            </Link>
          </nav>
          <SignedOut>
            <div className="flex items-center gap-3">
              <Link to="/login" className="px-2 py-2 text-sm font-medium text-muted hover:text-fg">
                Sign in
              </Link>
              <Link to="/signup">
                <Button size="sm" className="h-10 rounded-full px-5 text-sm font-semibold">
                  Create account
                </Button>
              </Link>
            </div>
          </SignedOut>
        </div>
      </header>

      <main>
        <section className="bg-brand-navy text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 pb-16 pt-6 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:gap-10 lg:pb-24 lg:pt-20">
            <div className="order-2 lg:order-1">
              <p className="bridge-launch-badge">Now launching</p>
              <p className="mt-5 text-xs font-semibold uppercase tracking-[0.22em] text-brand-cyan">
                Film rights · Production · Worldwide licensing · Media services
              </p>
              <h1 className="mt-5 font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.03em] sm:text-6xl lg:text-7xl">
                Your film. A confirmed stage.
                <br />
                Worldwide buyers.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-8 text-white/70">
                Submit a film or story. We review it, then take it to Crayons Loop, buyers and
                investors.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Link to="/signup" search={{ role: "creator" }}>
                  <Button className="h-12 rounded-full px-7 text-base font-semibold">
                    Submit a film
                  </Button>
                </Link>
                <Link to="/signup" search={{ role: "buyer" }}>
                  <Button
                    variant="outline"
                    className="h-12 rounded-full border-white/30 bg-transparent px-7 text-base font-semibold text-white hover:bg-white/10 hover:text-white"
                  >
                    Buyer access
                  </Button>
                </Link>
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
                One payment, one submission credit. Reviewed for original series, film or
                documentary.
              </p>
              <Link to="/signup" search={{ role: "creator" }} className="mt-7">
                <Button className="h-11 w-full rounded-full font-semibold">Submit a story</Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Review-based
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Finished Film</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                One clean submission. After review and agreement: Loop public, buyers and investors
                private.
              </p>
              <Link to="/signup" search={{ role: "creator" }} className="mt-7">
                <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                  Submit a film
                </Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Quote on enquiry
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Production</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                Production planning, on-set coordination, DIT, post-production and delivery —
                scoped to each project.
              </p>
              <Link to="/contact" search={{ service: "production" }} className="mt-7">
                <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                  Discuss a project
                </Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Quote on enquiry
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Media Services</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                Cloud storage, DIT Agent, post-production, QC and delivery — scoped and priced per
                project.
              </p>
              <Link to="/contact" className="mt-7">
                <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                  Enquire
                </Button>
              </Link>
            </article>
          </div>
          <nav
            aria-label="Workspaces"
            className="-mx-5 mt-8 flex snap-x gap-2.5 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {WORKSPACES.map((w) => (
              <Link
                key={w.role}
                to="/signup"
                search={{ role: w.role }}
                className="flex min-h-11 shrink-0 snap-start items-center gap-2 rounded-full border border-line bg-white px-4 py-2.5 text-sm transition hover:border-accent hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="font-semibold text-fg">{w.label}</span>
                <span className="hidden text-muted min-[420px]:inline">{w.line}</span>
                <span aria-hidden="true" className="text-accent">
                  →
                </span>
              </Link>
            ))}
            <Link
              to="/contact"
              search={{ audience: "investor" }}
              className="flex min-h-11 shrink-0 snap-start items-center gap-2 rounded-full border border-line bg-white px-4 py-2.5 text-sm transition hover:border-accent hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="font-semibold text-fg">Request Investor Access</span>
              <span className="hidden text-muted min-[420px]:inline">Reviewed access</span>
              <span aria-hidden="true" className="text-accent">
                →
              </span>
            </Link>
          </nav>
        </section>

        <section id="films" className="bg-brand-navy text-white">
          <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 lg:py-20">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                  Featured films
                </h2>
                <p className="mt-2 text-white/60">
                  On the Bridge stage — licensing enquiries open to buyers worldwide. Terms
                  confirmed during enquiry.
                </p>
              </div>
              <Link
                to="/signup"
                search={{ role: "buyer" }}
                className="text-sm font-semibold text-brand-cyan hover:underline"
              >
                Request buyer access →
              </Link>
            </div>
            <div className="-mx-5 mt-9 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0">
              {FEATURED.map((film) => (
                <article
                  key={film.title}
                  className="bridge-card w-[82%] shrink-0 snap-center overflow-hidden rounded-3xl bg-white/[0.06] ring-1 ring-white/10 sm:w-auto"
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
                  <div className="p-6">
                    <h3 className="font-display text-2xl font-semibold leading-snug">
                      {film.title}
                    </h3>
                    <p className="mt-1 text-sm text-white/60">{film.meta}</p>
                    <span className="mt-4 inline-block rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-brand-sky">
                      Licensing enquiries open
                    </span>
                    <div className="mt-5 flex flex-wrap items-center gap-3">
                      {film.trailerAvailable ? (
                      <a
                        href="https://crayonsloop.in/plans"
                        className="inline-flex min-h-11 items-center rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-brand-navy transition hover:bg-brand-sky focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        ▶ Watch trailer with plan
                      </a>
                      ) : null}
                      <Link
                        to="/contact"
                        search={{ film: film.title }}
                        className="py-2.5 text-sm font-semibold text-brand-cyan hover:underline"
                      >
                        Licensing enquiry →
                      </Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="production" className="mx-auto max-w-6xl px-5 py-14 sm:px-6 lg:py-16">
          <div className="flex flex-col gap-3 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">Crayons Bridge</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Production &amp; Development
              </h2>
              <p className="mt-2 max-w-2xl leading-7 text-muted">
                From story development to final delivery — production planning, coordination,
                DIT, post-production and quality control, brought together in one workflow.
              </p>
            </div>
            <Link to="/contact" search={{ service: "production" }} className="shrink-0 text-sm font-semibold text-accent hover:underline">
              Discuss a production →
            </Link>
          </div>
          <div className="mt-6 grid gap-5 sm:grid-cols-3">
            <div className="py-2">
              <h3 className="font-semibold">Development &amp; Planning</h3>
              <p className="mt-2 text-sm leading-6 text-muted">Concept development, project planning and production coordination.</p>
            </div>
            <div className="border-line py-2 sm:border-l sm:pl-5">
              <h3 className="font-semibold">On-set &amp; DIT</h3>
              <p className="mt-2 text-sm leading-6 text-muted">Media ingest, verified backups, camera-card records and DIT sign-off.</p>
            </div>
            <div className="border-line py-2 sm:border-l sm:pl-5">
              <h3 className="font-semibold">Post &amp; Delivery</h3>
              <p className="mt-2 text-sm leading-6 text-muted">Edit, colour, sound, subtitles, mastering, QC and delivery.</p>
            </div>
          </div>
          <div className="mt-10 rounded-2xl border border-line bg-surface p-6 sm:p-8">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="font-display text-2xl font-semibold">Selected film catalogue</h3>
                <p className="mt-1 text-sm text-muted">Selected titles marketed by Crayons Bridge. Hindi and Kannada versions are listed as available.</p>
              </div>
              <Link to="/contact" search={{ audience: "buyer" }} className="text-sm font-semibold text-accent hover:underline">Buyer enquiry →</Link>
            </div>
            <ul className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {["Vaathil", "Swapna Sundari", "Anjaam Vedham", "Jamalinte Punjiri"].map((title) => (
                <li key={title} className="flex items-center justify-between gap-3 border-b border-line py-3 text-sm">
                  <span className="font-medium">{title}</span>
                  <span className="shrink-0 text-muted">Hindi · Kannada</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="services" className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Media services
          </h2>
          <p className="mt-2 text-muted">
            From set to screen — storage, DIT and post, scoped and priced per project. Quote on
            enquiry, no surprises.
          </p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {FLAGSHIP_SERVICES.map((service) => (
              <article
                key={service.name}
                className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7"
              >
                <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                  Quote on enquiry
                </span>
                <h3 className="mt-5 font-display text-2xl font-semibold">{service.name}</h3>
                <p className="mt-2 leading-7 text-muted">{service.line}</p>
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {service.points.map((point) => (
                    <li key={point} className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                      />
                      {point}
                    </li>
                  ))}
                </ul>
                <Link to="/contact" search={{ service: service.service }} className="mt-7">
                  <Button variant="outline" className="h-11 w-full rounded-full font-semibold">
                    Request quote
                  </Button>
                </Link>
              </article>
            ))}
          </div>
          <ul className="mt-10 grid gap-x-10 gap-y-4 text-lg sm:grid-cols-2 lg:grid-cols-3">
            {SERVICES.map((s) => (
              <li key={s} className="flex items-center gap-3 border-b border-line pb-4">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                {s}
              </li>
            ))}
          </ul>
          <div className="mt-14 flex flex-col items-start justify-between gap-6 rounded-3xl bg-[#0b1220] p-8 text-white sm:flex-row sm:items-center lg:p-10">
            <div className="flex items-center gap-5">
              <img
                src="/brand/crayons-loop-logo.png"
                alt="Crayons Loop"
                className="max-h-14 w-28 object-contain"
                loading="lazy"
              />
              <div>
                <h2 className="font-display text-2xl font-semibold">Crayons Loop</h2>
                <p className="mt-1 text-white/60">
                  One destination on the Bridge stage — our own streaming home, alongside worldwide
                  buyer licensing.
                </p>
              </div>
            </div>
            <a
              href="https://crayonsloop.in/"
              target="_blank"
              rel="noreferrer"
              className="rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#0b1220] hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              Visit Crayons Loop ↗
            </a>
          </div>
          <div className="mt-16 text-center">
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
        <section aria-labelledby="rental-collaboration-heading" className="border-t border-line bg-surface/60 px-5 py-10 sm:px-6">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-center gap-4 text-center sm:flex-row sm:gap-7 sm:text-left">
            <div className="flex h-20 w-52 shrink-0 items-center justify-center rounded-xl border border-line bg-white px-2 shadow-sm">
              <img
                src="/brand/candid-cameras-logo.svg"
                alt="CANDID CAMERAS"
                width={220}
                height={74}
                className="h-full w-full object-contain"
                loading="lazy"
                decoding="async"
              />
            </div>
            <div>
              <p id="rental-collaboration-heading" className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">Our Rental Collaboration</p>
              <p className="mt-1 font-display text-xl font-bold tracking-[0.04em] text-fg">CRAYONS BRIDGE × CANDID CAMERAS</p>
              <p className="mt-1 text-sm font-medium text-muted">Professional Camera &amp; Lens Rental House</p>
              <ul className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm text-muted sm:justify-start">
                <li>Cinema Cameras</li>
                <li>Prime &amp; Zoom Lenses</li>
                <li>Camera Accessories</li>
              </ul>
              <p className="mt-3 text-xs text-muted">An official Camera &amp; Lens Rental collaboration with Crayons Bridge.</p>
              <span className="mt-3 inline-flex rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">Rental Booking: Pending Provider Approval</span>
            </div>
          </div>
        </section>

      </main>

      <footer className="border-t border-line px-5 py-10 text-sm text-muted sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 sm:flex-row">
          <div className="flex flex-col items-center gap-2 sm:items-start">
            <BrandMark />
            <p>© 2026 StreamVista OPC Pvt Ltd.</p>
          </div>
          <nav aria-label="Footer links" className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            <a
              href="https://crayonsloop.in/"
              target="_blank"
              rel="noreferrer"
              className="hover:text-fg"
            >
              Crayons Loop ↗
            </a>
            <a href="/services" className="hover:text-fg">Services</a>
            <a href="/pricing" className="hover:text-fg">Pricing</a>
            <Link to="/privacy" className="hover:text-fg">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-fg">
              Terms
            </Link>
            <Link to="/contact" className="hover:text-fg">
              Contact
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

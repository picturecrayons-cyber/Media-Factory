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
    meta: "Malayalam · 2024 · Drama",
    poster:
      "/api/public/featured-poster?slug=jananam-1947-pranayam-thudarunnu&variant=vertical",
    focal: "50% 30%",
  },
  {
    title: "Pranayam 1947",
    meta: "Telugu · Drama",
    poster:
      "/api/public/featured-poster?slug=pranayam-1947&variant=vertical",
    focal: "50% 38%",
  },
  {
    title: "Malayalakkara Residency",
    meta: "Malayalam · 2014 · Comedy",
    // Verified owner artwork via the allowlisted featured-poster route,
    // vertical variant for 2:3 slots (static 480x720 posters pixelate).
    poster:
      "/api/public/featured-poster?slug=malayalakkara-residency&variant=vertical" as string | null,
    focal: "58% 42%",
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
    if (sessionQ.data?.home)
      return <Navigate to={sessionQ.data.home as any} replace />;
    if (!sessionQ.data?.profile) return <Navigate to="/onboarding" replace />;
  }

  const feeLabel = storyFeeQ.data
    ? `${storyFeeQ.data.feeLabel} / submission`
    : "Per submission";

  return (
    <div className="min-h-screen bg-white text-fg antialiased selection:bg-accent/20">
      <header className="sticky top-0 z-50 border-b border-line bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-5 px-5 py-3.5 sm:px-6">
          <Link
            to="/"
            aria-label="Crayons Bridge home"
            className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          >
            <BrandMark />
          </Link>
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
            <a href="#services" className="hover:text-fg">
              Services
            </a>
            <Link to="/film-licensing" className="hover:text-fg">
              Licensing
            </Link>
          </nav>
          <SignedOut>
            <div className="flex items-center gap-3">
              <Link
                to="/login"
                className="px-2 py-2 text-sm font-medium text-muted hover:text-fg"
              >
                Sign in
              </Link>
              <Link to="/signup">
                <Button
                  size="sm"
                  className="h-10 rounded-full px-5 text-sm font-semibold"
                >
                  Create account
                </Button>
              </Link>
            </div>
          </SignedOut>
        </div>
      </header>

      <main>
        <section className="bg-brand-navy text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-14 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:pb-24 lg:pt-20">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brand-cyan">
                Film rights · Worldwide licensing · Media services
              </p>
              <h1 className="mt-5 font-display text-5xl font-semibold leading-[1.02] tracking-[-0.03em] sm:text-6xl lg:text-7xl">
                Your film. A confirmed stage.
                <br />
                Worldwide buyers.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-8 text-white/70">
                Bridge is the stage for every film and story that meets our
                criteria. After review and agreement, it streams on Crayons
                Loop and is offered for licence to buyers and investors
                worldwide. We build that bridge.
              </p>
              <div className="mt-9 flex flex-wrap gap-3">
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
            <div className="grid grid-cols-3 gap-3" aria-hidden="true">
              {FEATURED.map((film, i) => (
                <div
                  key={film.title}
                  className={`bridge-poster overflow-hidden rounded-2xl bg-white/10 ring-1 ring-white/10 ${i === 1 ? "bridge-hero-poster-delayed mt-8" : "bridge-hero-poster"}`}
                >
                  {film.poster ? (
                    <img
                      src={film.poster}
                      alt=""
                      width={480}
                      height={720}
                      sizes="(max-width: 640px) 30vw, 220px"
                      style={{ objectPosition: film.focal }}
                      className="aspect-[2/3] w-full object-cover"
                      loading={i === 0 ? "eager" : "lazy"}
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

        <section
          id="start"
          className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20"
        >
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Start here
          </h2>
          <p className="mt-2 text-muted">Prices up front. No surprises.</p>
          <div className="mt-9 grid gap-4 md:grid-cols-3">
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full bg-accent px-3 py-1 text-xs font-bold text-accent-fg">
                {feeLabel}
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">
                Story / Concept
              </h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                One payment, one submission credit. Reviewed for original
                series, film or documentary.
              </p>
              <Link to="/signup" search={{ role: "creator" }} className="mt-7">
                <Button className="h-11 w-full rounded-full font-semibold">
                  Submit a story
                </Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Review-based
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">
                Finished Film
              </h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                One clean submission. After review and agreement: a confirmed
                streaming stage on Loop, plus private licensing to buyers and
                investors worldwide.
              </p>
              <Link to="/signup" search={{ role: "creator" }} className="mt-7">
                <Button
                  variant="outline"
                  className="h-11 w-full rounded-full font-semibold"
                >
                  Submit a film
                </Button>
              </Link>
            </article>
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                Quote on enquiry
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">
                Media Services
              </h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                Cloud storage, DIT Agent, post-production, QC and delivery — scoped and priced
                per project.
              </p>
              <Link to="/contact" className="mt-7">
                <Button
                  variant="outline"
                  className="h-11 w-full rounded-full font-semibold"
                >
                  Enquire
                </Button>
              </Link>
            </article>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
            {WORKSPACES.map((w) => (
              <Link
                key={w.role}
                to="/signup"
                search={{ role: w.role }}
                className="font-semibold text-accent hover:underline"
              >
                {w.label} workspace{" "}
                <span className="font-normal text-muted">— {w.line} →</span>
              </Link>
            ))}
            <Link
              to="/contact"
              className="font-semibold text-accent hover:underline"
            >
              Request Investor Access{" "}
              <span className="font-normal text-muted">
                — reviewed access →
              </span>
            </Link>
          </div>
        </section>

        <section id="films" className="bg-brand-navy text-white">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                  Featured films
                </h2>
                <p className="mt-2 text-white/60">
                  On the Bridge stage — licensing enquiries open to buyers
                  worldwide. Terms confirmed during enquiry.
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
            <div className="mt-9 grid gap-4 sm:grid-cols-3">
              {FEATURED.map((film) => (
                <article
                  key={film.title}
                  className="bridge-card bridge-reveal overflow-hidden rounded-3xl bg-white/[0.06] ring-1 ring-white/10"
                >
                  {film.poster ? (
                    <img
                      src={film.poster}
                      alt={`${film.title} poster`}
                      width={480}
                      height={720}
                      sizes="(max-width: 640px) 92vw, (max-width: 1024px) 30vw, 400px"
                      style={{ objectPosition: film.focal }}
                      className="aspect-[2/3] w-full object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="flex aspect-[2/3] items-end bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy p-6">
                      <span className="font-display text-3xl font-semibold leading-tight">
                        {film.title}
                      </span>
                    </div>
                  )}
                  <div className="p-6">
                    <h3 className="font-display text-xl font-semibold leading-snug">
                      {film.title}
                    </h3>
                    <p className="mt-1 text-sm text-white/60">{film.meta}</p>
                    <span className="mt-4 inline-block rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-brand-sky">
                      Licensing enquiries open
                    </span>
                    <Link
                      to="/contact"
                      className="mt-5 block text-sm font-semibold text-brand-cyan hover:underline"
                    >
                      Licensing enquiry →
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="services"
          className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20"
        >
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Media services
          </h2>
          <p className="mt-2 text-muted">
            From set to stage to worldwide screens — storage, DIT and post
            prepare your content for Loop and buyer delivery, scoped and
            priced per project. Quote on enquiry, no surprises.
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {FLAGSHIP_SERVICES.map((service) => (
              <article
                key={service.name}
                className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7"
              >
                <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
                  Quote on enquiry
                </span>
                <h3 className="mt-5 font-display text-2xl font-semibold">
                  {service.name}
                </h3>
                <p className="mt-2 leading-7 text-muted">{service.line}</p>
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {service.points.map((point) => (
                    <li key={point} className="flex items-center gap-2">
                      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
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
              <li
                key={s}
                className="flex items-center gap-3 border-b border-line pb-4"
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full bg-accent"
                />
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
                <h2 className="font-display text-2xl font-semibold">
                  Crayons Loop
                </h2>
                <p className="mt-1 text-white/60">
                  One destination on the Bridge stage — our own streaming
                  home, alongside worldwide buyer licensing.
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
              Access and fulfilment are subject to eligibility, review,
              availability and applicable agreements.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-line px-5 py-10 text-sm text-muted sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 sm:flex-row">
          <p>
            <span className="font-semibold text-fg">Crayons Bridge</span> · ©
            2026 StreamVista OPC Pvt Ltd.
          </p>
          <nav
            aria-label="Footer links"
            className="flex flex-wrap justify-center gap-x-6 gap-y-2"
          >
            <Link to="/for-film-owners" className="hover:text-fg">
              Film Owners
            </Link>
            <Link to="/for-studios" className="hover:text-fg">
              Studios
            </Link>
            <Link to="/for-buyers" className="hover:text-fg">
              Buyers
            </Link>
            <Link to="/film-licensing" className="hover:text-fg">
              Licensing
            </Link>
            <Link to="/media-storage" className="hover:text-fg">
              Storage
            </Link>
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

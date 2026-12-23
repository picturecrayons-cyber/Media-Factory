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
// Bridge is a private business workspace. Consumer film discovery and public
// posters live on Crayons Loop. Never enumerate submitted or licensed titles here.
const FEATURED: Array<{
  title: string;
  slug: string;
  meta: string;
  poster: string | null;
  focal: string;
  trailerAvailable: boolean;
}> = [];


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

  const feeLabel = storyFeeQ.data ? `${storyFeeQ.data.feeLabel} + applicable GST / submission` : "Price shown before applicable GST";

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
                Film rights · Production · Worldwide licensing · Every frame. Protected. Prepared. Delivered.
              </p>
              <h1 className="mt-5 font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.03em] sm:text-6xl lg:text-7xl">
                From first idea to worldwide screens.
                <br />
                Your story. Our production network. Global opportunities.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-8 text-white/70">
                Develop, produce, prepare and present your film through one connected film-business ecosystem.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Link to="/signup" search={{ role: "creator" }}>
                  <Button className="h-12 rounded-full px-7 text-base font-semibold">
                    Submit your project
                  </Button>
                </Link>
                <Link to="/signup" search={{ role: "buyer" }}>
                  <Button
                    variant="outline"
                    className="h-12 rounded-full border-white/30 bg-transparent px-7 text-base font-semibold text-white hover:bg-white/10 hover:text-white"
                  >
                    Explore buyer access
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
            Every great film starts somewhere.
          </h2>
          <p className="mt-2 text-muted">Clear starting prices. Clear next steps.</p>
          <div className="mt-9 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
              <span className="w-fit rounded-full bg-accent px-3 py-1 text-xs font-bold text-accent-fg">
                {feeLabel}
              </span>
              <h3 className="mt-5 font-display text-2xl font-semibold">Story / Concept</h3>
              <p className="mt-2 flex-1 leading-7 text-muted">
                An idea today. A film tomorrow. Submit your original story, concept or screenplay for consideration.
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
                Your finished film deserves its next opportunity. Submit it for review and potential presentation to Crayons Loop, buyers and investors.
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
                Build the film without juggling the process. Production planning, on-set coordination, DIT, post-production and delivery—scoped to your project.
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
                Every frame. Protected, prepared and delivered. Cloud storage, DIT, post-production, QC and delivery—scoped to your project.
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
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-cyan">Crayons Loop</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Films belong on the screen. Private deals stay private.
              </h2>
              <p className="mt-3 leading-7 text-white/70">
                Discover publicly released films on Crayons Loop. Bridge keeps submissions,
                rights reviews, buyer discussions and commercial terms inside authorised workspaces.
              </p>
              <a href="https://crayonsloop.in/" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-white px-6 text-sm font-semibold text-brand-navy hover:bg-brand-sky">
                Explore films on Crayons Loop ↗
              </a>
            </div>
          </div>
        </section>

        <section id="production" className="mx-auto max-w-6xl px-5 py-14 sm:px-6 lg:py-16">
          <div className="flex flex-col gap-3 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">Crayons Bridge</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Build it from first draft to final delivery.
              </h2>
              <p className="mt-2 max-w-2xl leading-7 text-muted">
                From development to delivery, bring planning, production coordination, DIT, post and quality control into one connected workflow.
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
            <h3 className="font-display text-2xl font-semibold">Private catalogue. Controlled access.</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
              Submitted titles, ownership evidence, rights status, buyer terms and investor materials
              are not displayed on this public page. Verified buyers receive title information only
              through an approved, access-controlled Bridge workspace.
            </p>
            <Link to="/signup" search={{ role: "buyer" }} className="mt-5 inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">
              Request verified buyer access →
            </Link>
          </div></div>
        </section>

        <section id="services" className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Media services
          </h2>
          <p className="mt-2 text-muted">
            From set to screen, keep your media secure and your delivery workflow moving. Services are scoped and quoted per project.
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
              Your next production starts here.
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

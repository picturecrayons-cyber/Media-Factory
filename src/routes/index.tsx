import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PublicShell } from "@/components/bridge/public-catalogue";
import { Button } from "@/components/ui/button";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/")({ component: Home });

type FeaturedFilm = {
  title: string;
  slug: string;
  meta: string;
  poster: string | null;
  focal: string;
};

const FEATURED: FeaturedFilm[] = [
  {
    title: "Jananam 1947 Pranayam Thudarunnu",
    slug: "jananam-1947-pranayam-thudarunnu",
    meta: "Malayalam · 2024 · Drama",
    poster: "/api/public/featured-poster?slug=jananam-1947-pranayam-thudarunnu&variant=vertical",
    focal: "50% 30%",
  },
  {
    title: "Pranayam 1947",
    slug: "pranayam-1947",
    meta: "Telugu · Drama",
    poster: "/api/public/featured-poster?slug=pranayam-1947&variant=vertical",
    focal: "50% 38%",
  },
  {
    title: "Malayalakkara Residency",
    slug: "malayalakkara-residency",
    meta: "Malayalam · 2014 · Comedy",
    poster: "/api/public/featured-poster?slug=malayalakkara-residency&variant=vertical",
    focal: "58% 42%",
  },
];

function FilmCard({ film }: { film: FeaturedFilm }) {
  return (
    <article className="bridge-card w-[82%] shrink-0 snap-center overflow-hidden rounded-3xl bg-white/[0.06] ring-1 ring-white/10 sm:w-auto">
      <a href="/buyer" aria-label={`View ${film.title} in the film gallery`} className="block">
        {film.poster ? (
          <div className="relative aspect-[2/3] overflow-hidden bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy sm:aspect-[4/5]">
            <span className="absolute inset-0 grid place-items-center p-6 text-center font-display text-2xl font-semibold leading-tight text-white/80">{film.title}</span>
            <img src={film.poster} alt={`${film.title} poster`} width={480} height={720}
              sizes="(max-width: 640px) 82vw, (max-width: 1024px) 30vw, 400px"
              style={{ objectPosition: film.focal }} className="absolute inset-0 block h-full w-full object-cover"
              loading="eager" decoding="async" />
          </div>
        ) : null}
      </a>
      <div className="p-6">
        <h3 className="font-display text-2xl font-semibold leading-snug"><a href="/buyer" className="hover:underline">{film.title}</a></h3>
        <p className="mt-1 text-sm text-white/60">{film.meta}</p>
        <span className="mt-4 inline-block rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-brand-sky ring-1 ring-white/10">
          Featured · Discovery only
        </span>
      </div>
    </article>
  );
}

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
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brand-cyan">Film &amp; IP submissions · Secure storage · Licensing · Distribution · Syndication</p>
            <h1 className="mt-5 font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.03em] sm:text-6xl lg:text-7xl">Your film &amp; IP.<br />Ready for business.</h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-white/70">Create film metadata or submit a story / concept. Purchase secure storage before uploading trailers, artwork, documents or masters. Bridge connects eligible rights holders with buyers, distributors and investors.</p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link to="/submit-film"><Button className="h-12 rounded-full px-7 text-base font-semibold">Submit Finished Film</Button></Link>
              <Link to="/submit-concept"><Button variant="outline" className="h-12 rounded-full border-white/30 bg-transparent px-7 text-base font-semibold text-white hover:bg-white/10 hover:text-white">Submit Story / Concept</Button></Link>
              <a href="/buyer" className="inline-flex min-h-12 items-center px-3 text-sm font-semibold text-white/75 hover:text-white">Buyer access ↗</a>
            </div>
          </div>
          <div className="order-1 -mx-5 flex snap-x snap-mandatory gap-3 overflow-x-auto px-5 pb-3 sm:mx-0 sm:gap-4 sm:px-0 lg:order-2" aria-label="Featured film gallery">
            {FEATURED.map((film, i) => (
              <a key={film.title} href="/buyer" aria-label={`View ${film.title}`}
                className={`bridge-poster relative aspect-[2/3] w-[42%] shrink-0 snap-center overflow-hidden rounded-2xl bg-gradient-to-br from-brand-deep via-brand-blue to-brand-navy shadow-2xl shadow-black/40 ring-1 ring-white/15 sm:w-[38%] lg:w-[31%] ${i === 1 ? "bridge-hero-poster-delayed lg:mt-8" : "bridge-hero-poster"}`}>
                <span className="absolute inset-0 grid place-items-center p-3 text-center font-display text-sm font-semibold leading-tight text-white/80">{film.title}</span>
                {film.poster ? <img src={film.poster} alt={`${film.title} poster`} width={480} height={720} sizes="(max-width: 640px) 42vw, (max-width: 1024px) 38vw, 31vw" style={{ objectPosition: film.focal }} className="absolute inset-0 block h-full w-full object-cover" loading="eager" fetchPriority={i === 0 ? "high" : "auto"} decoding="async" /> : null}
              </a>
            ))}
          </div>
        </div>
      </section>

      <section id="start" className="mx-auto max-w-6xl px-5 py-16 sm:px-6 lg:py-20">
        <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Start here</h2>
        <p className="mt-2 text-muted">Prices up front. No surprises.</p>
        <div className="mt-9 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
            <span className="w-fit rounded-full bg-accent px-3 py-1 text-xs font-bold text-accent-fg">{feeLabel}</span>
            <h3 className="mt-5 font-display text-2xl font-semibold">Story / Concept</h3>
            <p className="mt-2 flex-1 leading-7 text-muted">One payment, one submission credit. Submit an original story, script, screenplay or concept for Bridge review.</p>
            <Link to="/submit-concept" className="mt-7"><Button className="h-11 w-full rounded-full font-semibold">Submit Story / Concept</Button></Link>
          </article>
          <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
            <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">Free submission · Metadata first</span>
            <h3 className="mt-5 font-display text-2xl font-semibold">Finished Film</h3>
            <p className="mt-2 flex-1 leading-7 text-muted">Create a film record and submit its metadata. Purchase storage before uploading the trailer, artwork, supporting documents or master film.</p>
            <Link to="/submit-film" className="mt-7"><Button variant="outline" className="h-11 w-full rounded-full font-semibold">Create film record</Button></Link>
          </article>
          <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
            <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">Paid plans · capacity based</span>
            <h3 className="mt-5 font-display text-2xl font-semibold">Secure Media Storage</h3>
            <p className="mt-2 flex-1 leading-7 text-muted">Storage for film masters, trailers, artwork, scripts and supporting documents. Capacity, retention and recovery terms are confirmed before an order.</p>
            <a href="/media-storage" className="mt-7"><Button variant="outline" className="h-11 w-full rounded-full font-semibold">Explore storage options</Button></a>
          </article>
          <article className="bridge-card bridge-reveal flex flex-col rounded-3xl border border-line bg-surface p-7">
            <span className="w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">Business opportunities</span>
            <h3 className="mt-5 font-display text-2xl font-semibold">Licensing &amp; Distribution</h3>
            <p className="mt-2 flex-1 leading-7 text-muted">Explore film rights, territory licensing, distribution, syndication and IP deals. Publication and listing remain subject to independent approvals.</p>
            <a href="/film-licensing" className="mt-7"><Button variant="outline" className="h-11 w-full rounded-full font-semibold">Explore business opportunities</Button></a>
          </article>
        </div>
        <p className="mt-6 text-sm text-muted">Investor? Reviewed access, no access fee. <Link to="/contact" search={{ audience: "investor" }} className="font-semibold text-accent hover:underline">Request Investor Access →</Link></p>
      </section>

      <section id="featured-films" className="bg-brand-navy text-white">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 lg:py-20">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brand-cyan">Licensing stage · Featured discovery</p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Featured Films</h2>
          <a href="/buyer" className="mt-3 inline-block text-sm font-semibold text-brand-cyan hover:underline">Explore catalogue →</a>
          <p className="mt-2 max-w-2xl text-white/60">Selected films for discovery. Featuring a title does not mean that it is available for licensing or that Crayons Bridge has authority to offer it to external buyers.</p>
          <div className="-mx-5 mt-9 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0">
            {FEATURED.map((film) => <FilmCard key={film.slug} film={film} />)}
          </div>
        </div>
      </section>

      <section id="available-for-licensing" className="mx-auto max-w-6xl px-5 py-16 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Rights-approved inventory</p>
        <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Available for Licensing</h2>
        <p className="mt-2 max-w-2xl leading-7 text-muted">Only titles with verified external buyer mandate, active rights, legal approval and required QC approval appear here. Loop-only permissions are not external sublicensing authority.</p>
        <div className="mt-7 rounded-2xl border border-line bg-surface p-6">
          <p className="font-semibold">No titles are currently verified for external buyer licensing.</p>
          <p className="mt-1 text-sm text-muted">Please contact Crayons Bridge for a rights-specific enquiry. No title availability is implied by this section.</p>
          <Link to="/contact" search={{ audience: "buyer" }} className="mt-4 inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">Contact the licensing team</Link>
        </div>
      </section>

      <section id="previously-licensed" className="bg-surface-secondary">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Verified historical rights records</p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Previously Licensed Films</h2>
          <p className="mt-2 max-w-2xl leading-7 text-muted">This section is reserved for completed licences supported by a signed agreement or authoritative transaction record. It is separate from current licensing availability.</p>
          <div className="mt-7 rounded-2xl border border-line bg-surface p-6">
            <p className="font-semibold">Historical licensing records are being verified.</p>
            <p className="mt-1 text-sm text-muted">No historical title is listed here until its supporting agreement or transaction evidence is confirmed.</p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-3xl border border-line bg-surface p-7">
            <h2 className="font-display text-2xl font-semibold">Media services</h2>
            <p className="mt-2 leading-7 text-muted">DIT Agent, camera-card verification, catalogue preparation and authorised media handover — paid services scoped to the Studio and project.</p>
            <a href="/services" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">See services &amp; prices →</a>
          </div>
          <div className="rounded-3xl border border-line bg-surface p-7">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Bridge commercial terms</p>
            <h2 className="mt-2 font-display text-2xl font-semibold">Explore pricing &amp; partnerships</h2>
            <p className="mt-2 leading-7 text-muted">See submission fees, storage options, Studio service pricing, referral terms and territory partnership information in one place.</p>
            <a href="/pricing" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">View all pricing &amp; partnerships →</a>
          </div>
        </div>
        <div className="mt-14 text-center">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your stage is waiting.</h2>
          <Link to="/signup" className="mt-7 inline-block"><Button className="h-12 rounded-full px-8 text-base font-semibold">Create account</Button></Link>
          <p className="mx-auto mt-5 max-w-xl text-xs leading-5 text-muted">Access and fulfilment are subject to eligibility, review, availability and applicable agreements.</p>
        </div>
      </section>
    </PublicShell>
  );
}

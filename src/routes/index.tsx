import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";

export const Route = createFileRoute("/")({ component: Home });

const FEATURED_FILMS = [
  { id: "cb8c141dc72d727a53a4f35d8851e100", name: "Jananam 1947 Pranayam Thudarunnu" },
  { id: "f15e0a5385aaf8365f6ad730de747da0", name: "Pranayam 1947" },
  { id: "858f0ec5a11bc9acd2e9c20266541a3a", name: "Malayalakkara Residency" },
] as const;

function FeaturedFilmsCarousel() {
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = (direction: -1 | 1) => {
    scroller.current?.scrollBy({ left: direction * 360, behavior: "smooth" });
  };

  return (
    <section id="featured-films" aria-labelledby="featured-films-heading" className="border-b border-line bg-surface py-12 sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Crayons Bridge catalogue</p>
            <h2 id="featured-films-heading" className="mt-2 font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">Featured Films from Crayons Bridge</h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">Selected titles from our film catalogue. Licensing enquiries are subject to title-specific rights and availability review.</p>
          </div>
          <div className="hidden shrink-0 gap-2 sm:flex">
            <Button type="button" variant="outline" size="sm" aria-label="Scroll featured films left" onClick={() => scroll(-1)} className="h-10 w-10 rounded-full border-line p-0">‹</Button>
            <Button type="button" variant="outline" size="sm" aria-label="Scroll featured films right" onClick={() => scroll(1)} className="h-10 w-10 rounded-full border-line p-0">›</Button>
          </div>
        </div>
        <div ref={scroller} className="mt-7 flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-smooth pb-4">
          {FEATURED_FILMS.map((film) => (
            <article key={film.id} className="w-[min(76vw,260px)] shrink-0 snap-start overflow-hidden rounded-2xl border border-line bg-white shadow-xs sm:w-[280px]">
              <div className="aspect-[2/3] overflow-hidden bg-surface">
                <img
                  src={`/api/public/featured-film-poster?titleId=${film.id}`}
                  alt={`${film.name} film poster`}
                  className="h-full w-full object-cover"
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <div className="p-4">
                <h3 className="min-h-12 font-display text-base font-semibold leading-snug text-fg">{film.name}</h3>
                <Link to="/login" className="mt-3 inline-flex text-xs font-semibold text-accent hover:underline">Sign in for licensing enquiries →</Link>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const WORKFLOW_STEPS = [
  { step: "01", title: "Upload", description: "Add masters and supporting assets." },
  { step: "02", title: "QC", description: "Review technical readiness." },
  { step: "03", title: "Rights", description: "Manage ownership and availability." },
  { step: "04", title: "License", description: "Manage screeners and deals." },
  { step: "05", title: "Deliver", description: "Authorize secure distribution." },
  { step: "06", title: "Earn", description: "Track approved revenue and settlement activity." },
];

function Home() {
  const { user, isPending } = useCurrentUserState();
  const sessionQ = useQuery({
    queryKey: ["bridge-session", user?.id],
    queryFn: () => getBridgeSession(),
    enabled: !isPending && Boolean(user),
    retry: false,
  });

  if (isPending || (user && sessionQ.isPending)) {
    return <main className="grid min-h-screen place-items-center bg-bg p-6"><p className="text-sm text-muted">Opening workspace…</p></main>;
  }
  if (user) {
    if (sessionQ.data?.home) return <Navigate to={sessionQ.data.home as any} replace />;
    if (!sessionQ.data?.profile) return <Navigate to="/onboarding" replace />;
  }

  return (
    <div className="min-h-screen bg-white text-fg antialiased selection:bg-accent/20 selection:text-fg">
      <header className="sticky top-0 z-50 border-b border-line bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-5 px-5 py-3.5 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-6 lg:gap-8"><BrandMark /></div>
          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-xs font-semibold text-muted md:flex">
            <a href="#featured-films" className="transition-colors hover:text-fg">Featured films</a>
            <a href="#partners" className="transition-colors hover:text-fg">Partners</a>
            <a href="#how-it-works" className="transition-colors hover:text-fg">Workflow</a>
            <a href="#audiences" className="transition-colors hover:text-fg">Who it’s for</a>
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <SignedOut>
              <Link to="/login" className="px-2 text-xs font-semibold text-muted transition-colors hover:text-fg">Sign in</Link>
              <Link to="/signup"><Button size="sm" className="rounded-full px-4 py-1.5 text-xs font-semibold shadow-xs">Create account</Button></Link>
            </SignedOut>
          </div>
        </div>
      </header>

      <main>
        <section className="bridge-home-hero border-b border-line bg-white">
          <div className="mx-auto max-w-7xl px-5 py-14 text-center sm:px-6 sm:py-16 lg:py-20">
            <div className="mx-auto max-w-5xl">
              <h1 className="bridge-hero-copy mx-auto mt-2 max-w-4xl font-display text-[2.45rem] font-semibold leading-[1.02] tracking-[-0.04em] text-fg sm:text-5xl lg:text-[3.9rem]">One bridge from content to market.</h1>
              <p className="bridge-hero-subcopy mx-auto mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg">Prepare. Protect. License. Deliver.</p>
              <div className="bridge-hero-actions mt-7 flex flex-wrap items-center justify-center gap-3 sm:mt-8">
                <Link to="/signup"><Button className="h-11 rounded-full px-6 text-sm font-semibold shadow-xs">Create account</Button></Link>
                <Link to="/login" className="px-2 text-sm font-semibold text-muted transition-colors hover:text-fg">Sign in</Link>
              </div>
            </div>
          </div>
        </section>

        <FeaturedFilmsCarousel />

        <section id="partners" aria-labelledby="streaming-destinations-heading" className="border-b border-line bg-white py-10 sm:py-12">
          <div className="mx-auto max-w-7xl px-4 sm:px-6"><div className="mx-auto max-w-5xl">
            <h2 id="streaming-destinations-heading" className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-muted">Our Streaming Destinations</h2>
            <div className="mt-8">
              <div className="mb-4"><h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-fg">Owned streaming destinations</h3><p className="mt-1 text-xs text-muted">Consumer streaming products operated within the Crayons ecosystem.</p></div>
              <div className="grid gap-3 md:grid-cols-2">
                <article className="flex min-h-36 items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4">
                  <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" aria-label="Visit Crayons Loop" className="flex h-16 w-28 shrink-0 items-center justify-center"><img src="/brand/crayons-loop-logo.png" alt="Crayons Loop" className="max-h-14 max-w-28 object-contain" loading="lazy" /></a>
                  <div><p className="font-display text-lg font-semibold text-fg">Crayons Loop</p><p className="mt-1 text-xs text-muted">Consumer streaming destination · Films and entertainment</p><a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-accent underline">Visit Crayons Loop ↗</a></div>
                </article>
                <article className="flex min-h-36 items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4">
                  <a href="https://crayonsloop.in/kids" target="_blank" rel="noreferrer" aria-label="Visit Crayons Loop Kids" className="flex h-16 w-28 shrink-0 items-center justify-center rounded-xl border border-line bg-white px-3"><span className="text-center font-display text-base font-bold leading-tight text-fg">LOOP<br /><span className="text-accent">KIDS</span></span></a>
                  <div><p className="font-display text-lg font-semibold text-fg">Crayons Loop Kids</p><p className="mt-1 text-xs text-muted">Dedicated children’s and family streaming destination · U-rated catalogue only</p><p className="mt-1 text-[11px] leading-relaxed text-muted">Kids titles appear only when separately approved and published for the Kids catalogue.</p><a href="https://crayonsloop.in/kids" target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-accent underline">Visit Loop Kids ↗</a></div>
                </article>
              </div>
            </div>
            <div className="mt-8">
              <div className="mb-4"><h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-fg">External distribution partners</h3><p className="mt-1 text-xs text-muted">Independent platforms that may review and accept licensed content.</p></div>
              <div className="grid gap-3 md:grid-cols-2">
                <article className="flex min-h-32 items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4">
                  <a href="https://in.bookmyshow.com/" target="_blank" rel="noreferrer" aria-label="Visit BookMyShow" className="flex h-16 w-28 shrink-0 items-center justify-center rounded-xl border border-line bg-white px-3"><span className="text-sm font-bold tracking-tight text-fg">BOOKMYSHOW</span></a>
                  <div><p className="font-semibold text-fg">BookMyShow STREAM</p><p className="mt-1 text-xs font-medium text-muted">External distribution partner</p><p className="mt-1 text-[11px] leading-relaxed text-muted">Content review and acceptance are subject to platform requirements and title-specific rights clearance.</p><a href="https://in.bookmyshow.com/" target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-accent underline">Visit BookMyShow ↗</a></div>
                </article>
              </div>
            </div>
          </div></div>
        </section>

        <section id="how-it-works" className="border-b border-line bg-surface/50 py-10 sm:py-12">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">From upload to delivery.</h2>
            <div className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {WORKFLOW_STEPS.map((step, idx) => <div key={step.step} className="bridge-workflow-card flex min-h-40 flex-col justify-between bg-surface p-5">
                <div><div className="flex items-center justify-between"><span className="font-mono text-xs font-bold text-accent">{step.step}</span>{idx < WORKFLOW_STEPS.length - 1 ? <span className="hidden text-faint text-xs lg:inline">→</span> : null}</div>
                  <h3 className="mt-3 font-display text-lg font-semibold text-fg">{step.title}</h3><p className="mt-1.5 text-xs leading-relaxed text-muted">{step.description}</p>
                </div>
              </div>)}
            </div>
          </div>
        </section>

        <section id="audiences" className="border-b border-line bg-surface py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Built for the media business.</h2>
            <div className="mt-10 grid gap-6 lg:grid-cols-2 xl:grid-cols-4">
              <article className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"><div><h3 className="font-display text-2xl font-semibold text-fg">Creators</h3><p className="mt-3 text-sm leading-relaxed text-muted">Manage your titles from upload to delivery.</p></div><div className="mt-8 border-t border-line pt-5"><Link to="/signup" search={{ role: "creator" }} className="inline-flex items-center text-xs font-semibold text-accent hover:underline">Start as Creator →</Link></div></article>
              <article id="studios" className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"><div><h3 className="font-display text-2xl font-semibold text-fg">Studios</h3><p className="mt-3 text-sm leading-relaxed text-muted">Manage catalogs, teams and rights.</p></div><div className="mt-8 border-t border-line pt-5"><Link to="/signup" search={{ role: "studio" }} className="inline-flex items-center text-xs font-semibold text-accent hover:underline">Create Studio Workspace →</Link></div></article>
              <article id="investors" className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"><div><h3 className="font-display text-2xl font-semibold text-fg">Investors</h3><p className="mt-3 text-sm leading-relaxed text-muted">Request access to approved participation records. Access is subject to review and separate written agreements.</p></div><div className="mt-8 border-t border-line pt-5"><Link to="/contact" className="inline-flex items-center text-xs font-semibold text-accent hover:underline">Request Investor Access →</Link></div></article>
              <article id="buyers" className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"><div><h3 className="font-display text-2xl font-semibold text-fg">Buyers</h3><p className="mt-3 text-sm leading-relaxed text-muted">Discover titles and manage licensing.</p></div><div className="mt-8 border-t border-line pt-5"><Link to="/signup" search={{ role: "buyer" }} className="inline-flex items-center text-xs font-semibold text-accent hover:underline">Explore Buyer Access →</Link></div></article>
            </div>
          </div>
        </section>

        <section className="border-b border-line bg-surface/50 py-12 sm:py-16"><div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 rounded-2xl border border-line bg-surface p-6 sm:p-8 md:flex-row md:items-center">
          <div><h3 className="font-display text-xl font-semibold text-fg">From rights to audience.</h3><p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">Crayons Bridge manages rights, licensing and distribution authorization. Crayons Loop is the consumer streaming experience.</p></div>
          <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center justify-center rounded-full border border-line px-5 py-3 text-sm font-semibold text-fg transition hover:border-accent hover:text-accent">Open Crayons Loop ↗</a>
        </div></section>

        <section className="border-b border-line bg-surface py-14 sm:py-20"><div className="mx-auto max-w-7xl px-4 text-center sm:px-6">
          <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Ready to move your content forward?</h2>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3"><Link to="/signup"><Button className="h-11 rounded-full px-6 text-sm font-semibold shadow-xs">Create account</Button></Link><Link to="/login"><Button variant="outline" className="h-11 rounded-full border-line px-6 text-sm font-semibold hover:border-line-strong">Sign in</Button></Link></div>
        </div></section>
      </main>

      <footer className="bg-surface px-4 py-10 text-xs text-muted sm:px-6"><div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 sm:flex-row">
        <div><span className="font-semibold text-fg">Crayons Bridge</span><span className="mx-2 text-muted/40">·</span><span>© 2026 StreamVista OPC Pvt Ltd.</span><span className="mx-2 text-muted/40">·</span><span>Crayons Bridge v1.0.0</span></div>
        <nav aria-label="Footer Legal and External Links" className="flex flex-wrap items-center gap-5 text-xs text-muted"><Link to="/privacy" className="transition-colors hover:text-fg">Privacy</Link><Link to="/terms" className="transition-colors hover:text-fg">Terms</Link><Link to="/contact" className="transition-colors hover:text-fg">Contact</Link></nav>
      </div></footer>
    </div>
  );
}

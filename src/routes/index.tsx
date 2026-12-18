import { useRef, useState } from "react";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";
import { listPublicMarketListings, type PublicMarketListing } from "@/lib/bridge/public-market";

export const Route = createFileRoute("/")({ component: Home });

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
    <div className="min-h-screen bg-bg text-fg antialiased selection:bg-accent/20">
      <header className="sticky top-0 z-50 border-b border-line bg-surface/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-3.5 sm:px-6 lg:px-8">
          <Link to="/" aria-label="Crayons Bridge home"><BrandMark className="text-fg" /></Link>
          <nav aria-label="Main navigation" className="hidden items-center gap-6 text-xs font-semibold text-muted lg:flex">
            <a href="#market" className="hover:text-fg">Film Market</a>
            <a href="#workspaces" className="hover:text-fg">Workspaces</a>
            <a href="#services" className="hover:text-fg">Services</a>
            <Link to="/film-licensing" className="hover:text-fg">Licensing</Link>
          </nav>
          <div className="flex items-center gap-3">
            <SignedOut>
              <Link to="/login" className="text-xs font-semibold text-muted hover:text-fg">Sign in</Link>
              <Link to="/signup"><Button size="sm" className="rounded-full bg-accent px-4 text-xs font-bold text-fg hover:bg-accent-strong">Join Bridge</Button></Link>
            </SignedOut>
          </div>
        </div>
      </header>

      <main>
        <section className="relative isolate overflow-hidden border-b border-line">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_75%_0%,rgba(0,114,145,0.14),transparent_42%),radial-gradient(ellipse_at_10%_70%,rgba(0,114,145,0.08),transparent_40%)]" />
          <div className="mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.05fr_.95fr] lg:items-center lg:gap-14 lg:py-24">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-accent">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" /> Film rights marketplace
              </div>
              <h1 className="mt-6 max-w-2xl font-display text-4xl font-semibold leading-[1.03] tracking-[-0.045em] sm:text-5xl lg:text-[4.4rem]">
                A film rights <span className="text-accent">marketplace.</span>
              </h1>
              <p className="mt-6 max-w-xl text-base leading-7 text-muted sm:text-lg">
                Crayons Bridge connects film owners, studios and OTT / distribution buyers. Owners submit films; Bridge checks ownership, rights, legal and QC before buyers can discover a title and request a licence.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/signup" search={{ role: "creator" }}><Button className="h-11 rounded-full bg-accent px-6 font-bold text-fg hover:bg-accent-strong">List your film</Button></Link>
                <Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="h-11 rounded-full rounded-full border-line-strong bg-elevated px-6 text-fg hover:bg-accent-soft">Buyer access</Button></Link>
              </div>
              <p className="mt-5 text-xs text-muted">Every public listing must clear Bridge rights, legal, QC and publication controls. A listing is not a licence or a revenue guarantee.</p>
            </div>
            <MarketListings />
          </div>
        </section>

        <section id="market" className="border-b border-line bg-elevated py-14 sm:py-16">
          <div className="mx-auto max-w-7xl px-5 sm:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div><p className="text-[10px] font-bold uppercase tracking-[0.22em] text-accent">Bridge film exchange</p><h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Films cleared for licensing</h2><p className="mt-2 text-sm text-muted">Browse films approved for buyer discovery. Each listing has passed Bridge’s required publication checks.</p></div>
              <Link to="/signup" search={{ role: "buyer" }} className="text-sm font-semibold text-accent hover:text-fg">Buyer access →</Link>
            </div>
            <MarketBoard />
          </div>
        </section>

        <section id="workspaces" className="border-b border-line bg-bg py-14 sm:py-16">
          <div className="mx-auto max-w-7xl px-5 sm:px-6">
            <div className="max-w-2xl"><p className="text-[10px] font-bold uppercase tracking-[0.22em] text-accent">One platform, clear roles</p><h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your workspace starts here.</h2></div>
            <div className="mt-8 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <WorkspaceCard eyebrow="For filmmakers & rights owners" title="Creator" description="Submit films and ownership documents. Track rights, legal and QC review." href="/signup" role="creator" />
              <WorkspaceCard eyebrow="For production houses" title="Studio" description="Manage studio titles, teams, production submissions and delivery preparation." href="/signup" role="studio" />
              <WorkspaceCard eyebrow="For OTT & acquisition teams" title="Buyer" description="Discover cleared films, enquire about rights and progress title-specific licensing." href="/signup" role="buyer" />
              <article className="rounded-2xl border border-line bg-elevated p-6 transition hover:border-accent"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-accent">For investors & strategic partners</p><h3 className="mt-3 font-display text-2xl font-semibold">Investor</h3><p className="mt-2 min-h-12 text-sm leading-6 text-muted">Request reviewed access for investment and strategic partnership enquiries.</p><Link to="/contact" className="mt-5 inline-flex text-sm font-semibold text-accent hover:text-fg">Request Investor Access →</Link></article>
            </div>
          </div>
        </section>

        <section id="services" className="border-b border-line bg-elevated py-14 sm:py-16">
          <div className="mx-auto max-w-7xl px-5 sm:px-6">
            <div className="max-w-2xl"><p className="text-[10px] font-bold uppercase tracking-[0.22em] text-accent">Media services</p><h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">From master to delivery.</h2><p className="mt-2 text-sm leading-6 text-muted">Bridge can also coordinate secure ingest, storage, QC preparation and media delivery when a licensed project needs them.</p></div>
            <div className="mt-8 grid gap-3 md:grid-cols-3">
              <ServiceCard number="01" title="Ingest & storage" description="Secure intake, verified copies, proxies and archive options." />
              <ServiceCard number="02" title="QC & preparation" description="Technical review, artwork, subtitles and delivery packaging." />
              <ServiceCard number="03" title="Licensing & delivery" description="Rights-scoped buyer discussions and authorised media handover." />
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-elevated p-5"><p className="text-sm text-muted">Need help preparing a film or delivery package?</p><Link to="/contact" className="text-sm font-semibold text-accent hover:text-fg">Talk to our team →</Link></div>
          </div>
        </section>
      </main>

      <footer className="bg-surface px-5 py-8 text-xs text-muted sm:px-6"><div className="mx-auto flex max-w-7xl flex-col justify-between gap-4 sm:flex-row sm:items-center"><div><span className="font-semibold text-fg">Crayons Bridge</span><span className="mx-2 text-slate-700">·</span>© 2026 StreamVista OPC Pvt Ltd.</div><nav aria-label="Footer links" className="flex flex-wrap gap-5"><Link to="/for-film-owners" className="hover:text-fg">Film Owners</Link><Link to="/for-studios" className="hover:text-fg">Studios</Link><Link to="/for-buyers" className="hover:text-fg">Buyers</Link><Link to="/film-licensing" className="hover:text-fg">Licensing</Link><Link to="/media-storage" className="hover:text-fg">Storage</Link><Link to="/privacy" className="hover:text-fg">Privacy</Link><Link to="/terms" className="hover:text-fg">Terms</Link><Link to="/contact" className="hover:text-fg">Contact</Link></nav></div></footer>
    </div>
  );
}

function MarketListings() {
  const market = useQuery({
    queryKey: ["bridge-public-market"],
    queryFn: () => listPublicMarketListings(),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const featured = (market.data?.listings ?? []).filter((listing) => listing.featured).slice(0, 4);
  return (
    <div className="relative">
      <div className="mb-3 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.18em] text-muted"><span>Market spotlight</span><span className="flex items-center gap-2 text-ok"><span className="h-1.5 w-1.5 rounded-full bg-ok" /> Live feed</span></div>
      {featured.length ? (
        <div className="grid grid-cols-4 gap-2 sm:gap-3">
          {featured.map((listing, index) => <div key={listing.id} className={index === 1 ? "translate-y-5" : ""}><PosterTile listing={listing} compact /></div>)}
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(120px,0.7fr)_1.3fr] items-center gap-5 rounded-3xl border border-line bg-elevated p-4 sm:p-6">
          <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-accent/20 bg-[radial-gradient(ellipse_at_50%_25%,rgba(0,114,145,.16),transparent_48%),linear-gradient(145deg,#eaf9fd,#f7fafc_70%)] p-4">
            <div className="flex h-full flex-col justify-between border border-line-strong p-3"><span className="text-[9px] font-bold tracking-[0.2em] text-accent">CRAYONS BRIDGE</span><span className="font-display text-xl font-semibold leading-tight">YOUR FILM<br/>NEXT IN<br/>THE MARKET</span><span className="text-[9px] uppercase tracking-widest text-muted">Rights-ready listings</span></div>
          </div>
          <div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-accent">The market is curated</p><h2 className="mt-2 font-display text-2xl font-semibold leading-tight sm:text-3xl">{market.isPending ? "Loading live listings…" : market.isError ? "Market feed temporarily unavailable" : "No public titles listed yet."}</h2><p className="mt-3 text-sm leading-6 text-muted">{market.isError ? "Please check again shortly." : "Titles appear here only after rights, owner acceptance, legal, QC and destination publication checks are complete."}</p><Link to="/signup" search={{ role: "creator" }} className="mt-4 inline-flex text-sm font-semibold text-accent hover:text-fg">Prepare a film for listing →</Link></div>
        </div>
      )}
    </div>
  );
}

function MarketBoard() {
  const market = useQuery({
    queryKey: ["bridge-public-market"],
    queryFn: () => listPublicMarketListings(),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const track = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<"all" | "film" | "series">("all");
  const listings = (market.data?.listings ?? []).filter((listing) => {
    if (filter === "all") return true;
    return filter === "series" ? /series|season|episode/i.test(listing.contentType) : !/series|season|episode/i.test(listing.contentType);
  });
  return (
    <div className="mt-7">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-elevated p-1">
          {(["all", "film", "series"] as const).map((value) => <button key={value} type="button" onClick={() => setFilter(value)} className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize ${filter === value ? "bg-accent text-fg" : "text-muted hover:text-fg"}`}>{value === "all" ? "All titles" : value}</button>)}
        </div>
        <div className="flex items-center gap-4 text-[10px] font-semibold uppercase tracking-wider text-muted"><span>{market.data?.listings.length ?? "—"} live listings</span><span>Updated automatically</span><div className="flex gap-1"><button type="button" aria-label="Scroll listings left" onClick={() => track.current?.scrollBy({ left: -360, behavior: "smooth" })} className="grid h-8 w-8 place-items-center rounded-full border border-line-strong text-fg hover:bg-accent-soft">←</button><button type="button" aria-label="Scroll listings right" onClick={() => track.current?.scrollBy({ left: 360, behavior: "smooth" })} className="grid h-8 w-8 place-items-center rounded-full border border-line-strong text-fg hover:bg-accent-soft">→</button></div></div>
      </div>
      {market.isPending ? <p className="py-10 text-sm text-muted">Loading verified listings…</p> : market.isError ? <p role="status" className="rounded-xl border border-line p-6 text-sm text-muted">The live catalogue is temporarily unavailable. Please try again shortly.</p> : listings.length ? (
        <div ref={track} className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-4 [scrollbar-width:thin] [scrollbar-color:rgba(0,114,145,.35)_transparent]">
          {listings.map((listing, index) => <div key={listing.id} className="w-[190px] shrink-0 snap-start sm:w-[220px]"><PosterTile listing={listing} index={index} /></div>)}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line-strong bg-elevated px-6 py-12 text-center"><p className="text-xs font-bold uppercase tracking-[0.2em] text-accent">No live inventory</p><h3 className="mt-3 font-display text-2xl font-semibold">The next listing starts with a cleared title.</h3><p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted">This board never displays drafts or titles awaiting rights, legal or QC approval.</p><Link to="/signup" search={{ role: "creator" }} className="mt-5 inline-flex text-sm font-semibold text-accent hover:text-fg">Submit a film →</Link></div>
      )}
    </div>
  );
}

function PosterTile({ listing, index = 0, compact = false }: { listing: PublicMarketListing; index?: number; compact?: boolean }) {
  return (
    <article className="group overflow-hidden rounded-xl border border-line bg-surface transition hover:-translate-y-1 hover:border-accent">
      <div className="relative aspect-[2/3] overflow-hidden bg-elevated">
        {listing.posterAvailable ? <img src={`/api/public/market-poster?id=${encodeURIComponent(listing.id)}`} alt={`${listing.title} poster`} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" /> : <div className="grid h-full place-items-center bg-[radial-gradient(ellipse_at_50%_20%,rgba(0,114,145,.16),transparent_50%),linear-gradient(145deg,#eaf9fd,#f7fafc)] p-5 text-center"><span className="font-display text-xl font-semibold">{listing.title}</span></div>}
        <div className="absolute left-2 top-2 rounded bg-black/65 px-2 py-1 text-[9px] font-bold tracking-widest text-ok">LIVE</div>
        {listing.featured ? <div className="absolute right-2 top-2 rounded bg-accent px-2 py-1 text-[9px] font-bold tracking-widest text-fg">FEATURED</div> : null}
      </div>
      <div className={compact ? "p-2.5" : "p-3.5"}>
        <div className="flex items-center justify-between gap-2 text-[9px] font-bold uppercase tracking-wider text-accent"><span>{listing.contentType || "Film"}</span><span>#{String(index + 1).padStart(3, "0")}</span></div>
        <h3 className={compact ? "mt-1 line-clamp-1 text-xs font-semibold text-fg" : "mt-2 line-clamp-2 min-h-10 text-sm font-semibold text-fg"}>{listing.title}</h3>
        <p className="mt-1 text-[10px] text-muted">{[listing.language, listing.year].filter(Boolean).join(" · ") || "Title listing"}</p>
        {!compact ? <div className="mt-3 flex items-center justify-between border-t border-line pt-3"><span className="text-[9px] font-semibold uppercase tracking-wider text-muted">Rights cleared</span><a href={`/contact?title=${encodeURIComponent(listing.title)}`} className="text-[10px] font-bold text-accent hover:text-fg">Enquire ↗</a></div> : null}
      </div>
    </article>
  );
}

function WorkspaceCard({ eyebrow, title, description, href, role }: { eyebrow: string; title: string; description: string; href: "/signup"; role: "creator" | "studio" | "buyer" }) {
  return <article className="rounded-2xl border border-line bg-elevated p-6 transition hover:border-accent"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-accent">{eyebrow}</p><h3 className="mt-3 font-display text-2xl font-semibold">{title}</h3><p className="mt-2 min-h-12 text-sm leading-6 text-muted">{description}</p><Link to={href} search={{ role }} className="mt-5 inline-flex text-sm font-semibold text-accent hover:text-fg">Open {title} workspace →</Link></article>;
}

function ServiceCard({ number, title, description }: { number: string; title: string; description: string }) {
  return <article className="rounded-2xl border border-line bg-elevated p-5"><span className="font-mono text-xs text-accent">{number}</span><h3 className="mt-3 font-semibold">{title}</h3><p className="mt-2 text-sm leading-6 text-muted">{description}</p></article>;
}

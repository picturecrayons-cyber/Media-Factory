import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";

export const Route = createFileRoute("/")({ component: Home });

const SERVICES = [
  ["01", "Media ingest", "Secure intake of masters and supporting assets."],
  ["02", "Master preparation", "Organise picture, audio, artwork and delivery materials."],
  ["03", "Technical QC", "Review technical readiness before release."],
  ["04", "Localisation", "Coordinate subtitles and dubbing when available."],
  ["05", "Packaging", "Prepare authorised buyer and destination packages."],
  ["06", "Storage", "Manage masters, proxies, recovery and archive assets."],
] as const;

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
    <div className="min-h-screen bg-white text-fg antialiased">
      <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3 sm:px-6">
          <Link to="/" aria-label="Crayons Bridge home"><BrandMark /></Link>
          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-sm text-muted md:flex">
            <Link to="/for-film-owners" className="hover:text-fg">Owners</Link>
            <Link to="/for-studios" className="hover:text-fg">Studios</Link>
            <Link to="/for-buyers" className="hover:text-fg">Buyers</Link>
            <Link to="/film-licensing" className="hover:text-fg">Licensing</Link>
            <Link to="/media-storage" className="hover:text-fg">Storage</Link>
          </nav>
          <SignedOut><div className="flex items-center gap-3"><Link to="/login" className="text-sm font-medium text-muted">Sign in</Link><Link to="/signup"><Button size="sm" className="rounded-full px-4">Create account</Button></Link></div></SignedOut>
        </div>
      </header>

      <main>
        <section className="border-b border-line bg-white">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6 sm:py-24">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Film rights · Licensing · Media delivery</p>
            <h1 className="mt-5 max-w-3xl font-display text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">Your film. Prepared for the right audience.</h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-muted">Prepare film assets, organise ownership evidence, manage licensing discussions and deliver approved media through one secure workspace.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/signup" search={{ role: "creator" }}><Button className="rounded-full px-6">Submit a Film</Button></Link>
              <Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="rounded-full px-6">Buyer Access</Button></Link>
              <Link to="/contact" className="inline-flex items-center px-3 text-sm font-semibold text-muted hover:text-fg">Business enquiry</Link>
            </div>
            <p className="mt-5 text-xs text-muted">Access, services and delivery are subject to verification, review and applicable agreements.</p>
          </div>
        </section>

        <section className="border-b border-line bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
            <div className="max-w-2xl"><p className="text-xs font-semibold uppercase tracking-wide text-accent">Choose your workspace</p><h2 className="mt-2 font-display text-3xl font-semibold">One platform. Three clear routes.</h2></div>
            <div className="mt-7 grid gap-3 md:grid-cols-3">
              <article className="rounded-xl border border-line bg-white p-5"><h3 className="font-semibold">Film owners & creators</h3><p className="mt-2 text-sm leading-6 text-muted">Submit titles, manage assets and follow review progress.</p><Link to="/signup" search={{ role: "creator" }} className="mt-5 inline-flex text-sm font-semibold text-accent">Creator workspace →</Link></article>
              <article className="rounded-xl border border-line bg-white p-5"><h3 className="font-semibold">Production studios</h3><p className="mt-2 text-sm leading-6 text-muted">Manage a verified studio catalogue and production handover.</p><Link to="/signup" search={{ role: "studio" }} className="mt-5 inline-flex text-sm font-semibold text-accent">Studio workspace →</Link></article>
              <article className="rounded-xl border border-line bg-white p-5"><h3 className="font-semibold">Content buyers</h3><p className="mt-2 text-sm leading-6 text-muted">Request access to eligible titles and licensing workflows.</p><Link to="/signup" search={{ role: "buyer" }} className="mt-5 inline-flex text-sm font-semibold text-accent">Buyer workspace →</Link></article>
            </div>
          </div>
        </section>

        <section id="services" className="border-b border-line bg-white">
          <div className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">Media services</p><h2 className="mt-2 font-display text-3xl font-semibold">From ingest to delivery.</h2>
            <div className="mt-7 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
              {SERVICES.map(([number,title,description]) => <article key={number} className="border-t border-line pt-4"><span className="font-mono text-xs text-muted">{number}</span><h3 className="mt-2 font-semibold">{title}</h3><p className="mt-1 text-sm leading-6 text-muted">{description}</p></article>)}
            </div>
            <Link to="/contact" className="mt-8 inline-flex text-sm font-semibold text-accent">Enquire about a service →</Link>
          </div>
        </section>

        <section className="border-b border-line bg-surface">
          <div className="mx-auto grid max-w-6xl gap-8 px-5 py-14 sm:px-6 lg:grid-cols-[1fr_1fr]">
            <div><p className="text-xs font-semibold uppercase tracking-wide text-accent">Rights & licensing</p><h2 className="mt-2 font-display text-3xl font-semibold">Clear rights. Clear terms.</h2><p className="mt-3 text-sm leading-7 text-muted">Define platform, territory, language, exclusivity, licence window and commercial terms. A deal is confirmed only after evidence review, authorised approval and an executed agreement.</p><Link to="/film-licensing" className="mt-5 inline-flex text-sm font-semibold text-accent">How licensing works →</Link></div>
            <div><p className="text-xs font-semibold uppercase tracking-wide text-accent">Delivery destination</p><h2 className="mt-2 font-display text-3xl font-semibold">Crayons Loop</h2><p className="mt-3 text-sm leading-7 text-muted">Our owned consumer streaming destination. Loop displays only titles authorised through Bridge.</p><a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="mt-5 inline-flex text-sm font-semibold text-accent">Visit Crayons Loop ↗</a></div>
          </div>
        </section>

        <section className="bg-white">
          <div className="mx-auto flex max-w-6xl flex-col gap-5 px-5 py-14 sm:px-6 md:flex-row md:items-center md:justify-between"><div><h2 className="font-display text-2xl font-semibold">Ready to work with Crayons Bridge?</h2><p className="mt-2 text-sm text-muted">Choose a workspace or send a business enquiry.</p></div><Link to="/contact"><Button variant="outline" className="rounded-full px-6">Contact Bridge</Button></Link></div>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-7 text-xs text-muted sm:px-6 md:flex-row md:items-center md:justify-between"><div><span className="font-semibold text-fg">Crayons Bridge</span><span className="mx-2">·</span>© 2026 StreamVista OPC Pvt Ltd</div><nav aria-label="Footer links" className="flex flex-wrap gap-4"><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/contact">Contact</Link><Link to="/for-film-owners">Film owners</Link><Link to="/for-studios">Studios</Link><Link to="/for-buyers">Buyers</Link></nav></div>
      </footer>
    </div>
  );
}

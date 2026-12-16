import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";

export const Route = createFileRoute("/")({ component: Home });

const WORKFLOW_STEPS = [
  { step: "01", title: "Submit", description: "Register a film or series and identify its owner, language and intended use." },
  { step: "02", title: "Prepare", description: "Organise masters, audio, artwork, subtitles and delivery assets." },
  { step: "03", title: "Verify", description: "Complete technical QC and separate rights and legal reviews." },
  { step: "04", title: "License", description: "Define the buyer, platform, territory, language, term and commercial model." },
  { step: "05", title: "Deliver", description: "Authorise a scoped package for an approved buyer or destination." },
  { step: "06", title: "Reconcile", description: "Track approved service revenue and licensing settlement records." },
];

const SERVICES = [
  { title: "Film & Media Ingest", description: "Assisted or self-service intake of film masters and supporting assets, with private, versioned file handling." },
  { title: "Master & Artwork Preparation", description: "Organise picture, audio, trailer, poster, metadata and other delivery-ready materials." },
  { title: "Technical Quality Control", description: "Review video, audio, subtitles and technical delivery requirements before release." },
  { title: "Subtitles & Dubbing", description: "Request language localisation, subtitle preparation and dubbing coordination, subject to confirmed service availability." },
  { title: "Platform Packaging & Delivery", description: "Prepare and authorise buyer-specific packages for eligible OTT, broadcaster and other media destinations." },
  { title: "Media Storage & Transfer", description: "Manage master, proxy, artwork, subtitle, recovery and archive storage options." },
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
          <Link to="/" aria-label="Crayons Bridge home"><BrandMark /></Link>
          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-xs font-semibold text-muted md:flex">
            <Link to="/for-film-owners" className="hover:text-fg">Film Owners</Link>
            <Link to="/for-studios" className="hover:text-fg">Studios</Link>
            <Link to="/for-buyers" className="hover:text-fg">Buyers</Link>
            <Link to="/film-licensing" className="hover:text-fg">Licensing</Link>
            <Link to="/media-storage" className="hover:text-fg">Storage</Link>
            <a href="#services" className="hover:text-fg">Services</a>
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <SignedOut>
              <Link to="/login" className="px-2 text-xs font-semibold text-muted hover:text-fg">Sign in</Link>
              <Link to="/signup"><Button size="sm" className="rounded-full px-4 py-1.5 text-xs font-semibold">Create account</Button></Link>
            </SignedOut>
          </div>
        </div>
      </header>

      <main className="bg-[#f7f6f2]">
        <section className="relative overflow-hidden border-b border-[#173d49] bg-[#102e39] text-white">
          <div className="pointer-events-none absolute -right-28 -top-32 h-[34rem] w-[34rem] rounded-full border border-white/10" />
          <div className="pointer-events-none absolute right-[-5rem] top-12 h-[26rem] w-[26rem] rounded-full border border-white/10" />
          <div className="mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-8 sm:py-24 lg:grid-cols-[1.15fr_.85fr] lg:items-center lg:gap-14">
            <div className="relative z-10 max-w-3xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#b9d8d9]"><span className="h-1.5 w-1.5 rounded-full bg-[#8ed1c6]" /> Film business infrastructure</div>
              <h1 className="mt-7 font-display text-5xl font-semibold leading-[.98] tracking-[-.045em] sm:text-6xl lg:text-[4.6rem]">From film delivery to the right deal.</h1>
              <p className="mt-6 max-w-2xl text-base leading-8 text-white/75 sm:text-lg">One professional workspace to prepare media, organise title rights, manage licensing conversations and deliver only what has been authorised.</p>
              <div className="mt-9 flex flex-wrap gap-3">
                <Link to="/signup" search={{ role: "creator" }}><Button className="h-12 rounded-full bg-[#d4eee7] px-6 text-sm font-semibold text-[#102e39] hover:bg-white">Bring a film to Bridge</Button></Link>
                <Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="h-12 rounded-full border-white/35 bg-transparent px-6 text-sm text-white hover:bg-white/10">Request buyer access</Button></Link>
              </div>
              <p className="mt-6 text-xs text-white/55">Access, rights, service fulfilment and delivery remain subject to verification and written authorisation.</p>
            </div>
            <div className="relative z-10">
              <div className="rounded-[2rem] border border-white/15 bg-[#173d49] p-5 shadow-2xl shadow-black/20 sm:p-7">
                <div className="flex items-center justify-between border-b border-white/10 pb-4"><div><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#9cc8c7]">Bridge workflow</p><p className="mt-1 font-display text-xl font-semibold">A clear path to delivery</p></div><span className="rounded-full border border-[#8ed1c6]/30 px-3 py-1 text-[10px] text-[#b9d8d9]">Evidence-led</span></div>
                <div className="mt-5 space-y-4">
                  {[
                    ["01","Prepare","Title, master, artwork and metadata"],
                    ["02","Verify","Technical QC and separate rights review"],
                    ["03","Agree","Buyer, scope, territory and commercial terms"],
                    ["04","Authorise","Approved package and destination delivery"]
                  ].map(([n,title,desc],i)=><div key={n} className="flex gap-4"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 font-mono text-xs text-[#b9d8d9]">{n}</div><div className="min-w-0 flex-1 border-b border-white/10 pb-4"><div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{title}</h2><span className="text-[10px] uppercase tracking-wider text-white/35">0{i+1}/04</span></div><p className="mt-1 text-sm text-white/60">{desc}</p></div></div>)}
                </div>
                <div className="mt-5 grid grid-cols-2 gap-3"><div className="rounded-xl bg-[#0d2731] p-3"><p className="text-[10px] uppercase tracking-widest text-white/45">Authority</p><p className="mt-1 text-sm font-semibold">Crayons Bridge</p></div><div className="rounded-xl bg-[#0d2731] p-3"><p className="text-[10px] uppercase tracking-widest text-white/45">Streaming</p><p className="mt-1 text-sm font-semibold">Crayons Loop</p></div></div>
              </div>
            </div>
          </div>
        </section>
        <section className="border-b border-[#e4e1d9] bg-white">
          <div className="mx-auto grid max-w-7xl gap-8 px-5 py-12 sm:px-8 lg:grid-cols-[.7fr_1.3fr] lg:items-center">
            <div><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#087b86]">Built around your role</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#17343d]">Three workspaces.<br/>One accountable process.</h2></div>
            <div className="grid gap-3 md:grid-cols-3">
              {[
                ["01","Creator","Your films, evidence, assets and progress.","creator"],
                ["02","Studio","Team coordination and a managed catalogue.","studio"],
                ["03","Buyer","Eligible titles, enquiries and licensing deals.","buyer"]
              ].map(([n,title,desc,role])=><Link key={title} to="/signup" search={{ role }} className="group rounded-2xl border border-[#e5e2da] bg-[#faf9f6] p-5 transition hover:-translate-y-1 hover:border-[#87b8b6] hover:shadow-lg"><span className="font-mono text-[11px] text-[#087b86]">{n} / WORKSPACE</span><h3 className="mt-5 font-display text-xl font-semibold text-[#17343d]">{title}</h3><p className="mt-2 min-h-12 text-sm leading-6 text-[#69777a]">{desc}</p><span className="mt-5 inline-block text-sm font-semibold text-[#087b86]">Explore workspace ↗</span></Link>)}
            </div>
          </div>
        </section>
        <section id="services" className="border-b border-[#e4e1d9] bg-[#f7f6f2]">
          <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 lg:py-20">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d9e3e1] bg-white/70 p-4"><div><p className="text-sm font-semibold text-[#17343d]">Investment & strategic partnerships</p><p className="mt-1 text-xs text-[#69777a]">For investor enquiries, request a reviewed introduction.</p></div><Link to="/contact" className="text-sm font-semibold text-[#087b86] hover:underline">Request Investor Access →</Link></div>
            <div className="flex flex-wrap items-end justify-between gap-6"><div className="max-w-2xl"><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#087b86]">Media services</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#17343d] sm:text-4xl">The work behind a release.</h2><p className="mt-3 text-sm leading-7 text-[#69777a]">Request production-ready support through a service scope. Each request is confirmed against real capacity, price and delivery terms.</p></div><Link to="/contact" className="text-sm font-semibold text-[#087b86] hover:underline">Discuss a service request →</Link></div>
            <div className="mt-9 grid gap-px overflow-hidden rounded-2xl border border-[#e2dfd7] bg-[#e2dfd7] md:grid-cols-2 xl:grid-cols-3">
              {SERVICES.map((service,i)=><article key={service.title} className="bg-white p-6 sm:p-7"><span className="font-mono text-xs text-[#087b86]">0{i+1} / SERVICE</span><h3 className="mt-4 font-display text-xl font-semibold text-[#17343d]">{service.title}</h3><p className="mt-2 text-sm leading-6 text-[#69777a]">{service.description}</p></article>)}
            </div>
          </div>
        </section>
        <section className="border-b border-[#e4e1d9] bg-white">
          <div className="mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-8 lg:grid-cols-2 lg:items-center lg:py-20">
            <div><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#087b86]">Rights & licensing</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#17343d] sm:text-4xl">Define the rights.<br/>Then make the deal.</h2><p className="mt-4 max-w-xl text-sm leading-7 text-[#69777a]">A platform name is not a licence. Bridge keeps territory, language, term, exclusivity, permitted uses and commercial terms attached to the specific title and agreement.</p><Link to="/film-licensing" className="mt-6 inline-flex text-sm font-semibold text-[#087b86] hover:underline">Explore film licensing →</Link></div>
            <div className="grid grid-cols-2 gap-3">
              {[
                ["01 / CONTENT","Feature films, series and eligible screen content."],
                ["02 / RIGHTS","Territory, language, licence window and exclusivity."],
                ["03 / USE","SVOD, TVOD, AVOD, FAST, broadcast and more."],
                ["04 / COMMERCIAL","Fixed fee, minimum guarantee or revenue share."]
              ].map(([h,d])=><div key={h} className="rounded-2xl border border-[#e5e2da] bg-[#faf9f6] p-5"><p className="text-[10px] font-semibold tracking-widest text-[#087b86]">{h}</p><p className="mt-3 text-sm leading-6 text-[#465c62]">{d}</p></div>)}
            </div>
          </div>
        </section>
        <section className="overflow-hidden bg-[#173d49] text-white">
          <div className="mx-auto grid max-w-7xl gap-8 px-5 py-14 sm:px-8 lg:grid-cols-[1fr_auto] lg:items-center lg:py-16"><div><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#a6d3cc]">Distribution destination</p><h2 className="mt-3 font-display text-3xl font-semibold">Crayons Loop</h2><p className="mt-2 max-w-2xl text-sm leading-7 text-white/70">Crayons Loop is the owned consumer streaming destination. Only titles authorised by Crayons Bridge can enter its public catalogue.</p></div><a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center rounded-full border border-white/30 px-5 text-sm font-semibold hover:bg-white/10">Visit Crayons Loop ↗</a></div>
        </section>
        <section className="bg-[#f7f6f2]">
          <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-14 sm:px-8 md:flex-row md:items-center md:justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#087b86]">Get started</p><h2 className="mt-2 font-display text-3xl font-semibold text-[#17343d]">Start with the right workspace.</h2><p className="mt-2 text-sm text-[#69777a]">Create an account for your role. Review and service gates remain visible throughout.</p></div><div className="flex flex-wrap gap-2"><Link to="/signup" search={{role:"creator"}}><Button className="rounded-full px-5">Film owner</Button></Link><Link to="/signup" search={{role:"studio"}}><Button variant="outline" className="rounded-full px-5">Studio</Button></Link><Link to="/signup" search={{role:"buyer"}}><Button variant="outline" className="rounded-full px-5">Buyer</Button></Link></div></div>
        </section>
      </main>

      <footer className="bg-surface px-4 py-10 text-xs text-muted sm:px-6"><div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 sm:flex-row"><div><span className="font-semibold text-fg">Crayons Bridge</span><span className="mx-2 text-muted/40">·</span><span>© 2026 StreamVista OPC Pvt Ltd.</span></div><nav aria-label="Footer links" className="flex flex-wrap items-center gap-5"><Link to="/for-film-owners" className="hover:text-fg">Film Owners</Link><Link to="/for-studios" className="hover:text-fg">Studios</Link><Link to="/for-buyers" className="hover:text-fg">Buyers</Link><Link to="/film-licensing" className="hover:text-fg">Licensing</Link><Link to="/media-storage" className="hover:text-fg">Storage</Link><Link to="/privacy" className="hover:text-fg">Privacy</Link><Link to="/terms" className="hover:text-fg">Terms</Link><Link to="/contact" className="hover:text-fg">Contact</Link></nav></div></footer>
    </div>
  );
}

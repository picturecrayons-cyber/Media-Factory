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

      <main>
        <section className="bridge-home-hero border-b border-line bg-white">
          <div className="mx-auto max-w-7xl px-5 py-16 text-center sm:px-6 sm:py-20 lg:py-24">
            <div className="mx-auto max-w-5xl">
              <div className="mx-auto flex justify-center"><BrandMark className="text-3xl sm:text-4xl lg:text-5xl" /></div>
              <p className="mt-8 text-xs font-semibold uppercase tracking-[0.2em] text-accent">Film Rights · Licensing · Media Services</p>
              <h1 className="bridge-hero-copy mx-auto mt-4 max-w-4xl font-display text-[2.45rem] font-semibold leading-[1.02] tracking-[-0.04em] text-fg sm:text-5xl lg:text-[3.9rem]">Your film. Prepared for the right audience.</h1>
              <p className="bridge-hero-subcopy mx-auto mt-5 max-w-3xl text-base leading-7 text-muted sm:text-lg">Crayons Bridge helps film owners and studios prepare content, organise rights, manage licensing discussions and securely deliver approved media to buyers and destinations.</p>
              <div className="bridge-hero-actions mt-8 flex flex-wrap items-center justify-center gap-3">
                <Link to="/signup" search={{ role: "creator" }}><Button className="h-11 rounded-full px-6 text-sm font-semibold">Submit a Film</Button></Link>
                <Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="h-11 rounded-full px-6 text-sm font-semibold">Buyer Access</Button></Link>
                <a href="#services" className="px-3 py-3 text-sm font-semibold text-muted hover:text-fg">Explore Media Services ↓</a>
              </div>
              <p className="mt-5 text-xs text-muted">Platform access and service fulfilment are subject to eligibility, review, availability and applicable agreements.</p>
            </div>
          </div>
        </section>

        <section id="platform" className="border-b border-line bg-surface py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">One platform, distinct workspaces</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">What can you do with Crayons Bridge?</h2><p className="mt-3 text-sm leading-7 text-muted">Choose the workspace that matches your role. Each workspace supports a different part of the film business.</p></div>
            <div className="mt-9 grid gap-4 lg:grid-cols-3">
              <article className="flex flex-col rounded-2xl border border-line bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wide text-accent">For filmmakers & rights owners</p><h3 className="mt-3 font-display text-2xl font-semibold">Creator Workspace</h3><p className="mt-3 flex-1 text-sm leading-6 text-muted">Submit films, manage title information and media assets, provide ownership evidence, and follow QC and rights-review progress.</p><Link to="/signup" search={{ role: "creator" }} className="mt-6 text-sm font-semibold text-accent hover:underline">Start as Creator →</Link></article>
              <article className="flex flex-col rounded-2xl border border-line bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wide text-accent">For production houses</p><h3 className="mt-3 font-display text-2xl font-semibold">Studio Workspace</h3><p className="mt-3 flex-1 text-sm leading-6 text-muted">Manage a studio catalogue, coordinate teams and production submissions, and organise title, asset and rights workflows.</p><Link to="/signup" search={{ role: "studio" }} className="mt-6 text-sm font-semibold text-accent hover:underline">Create Studio Workspace →</Link></article>
              <article className="flex flex-col rounded-2xl border border-line bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wide text-accent">For OTT & content acquisition teams</p><h3 className="mt-3 font-display text-2xl font-semibold">Buyer Workspace</h3><p className="mt-3 flex-1 text-sm leading-6 text-muted">Request buyer access, review eligible title listings and progress title-specific licensing and delivery workflows.</p><Link to="/signup" search={{ role: "buyer" }} className="mt-6 text-sm font-semibold text-accent hover:underline">Request Buyer Access →</Link></article>
            </div>
          </div>
        </section>

        <section id="services" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Media services</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Practical services for film and media delivery.</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-muted">Understand the work involved before requesting a service. Scope, availability, turnaround and pricing are confirmed individually; catalogue presence alone is not a fulfilment commitment.</p>
            <div className="mt-9 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {SERVICES.map((service, index) => <article key={service.title} className="rounded-2xl border border-line bg-surface p-6"><span className="font-mono text-xs text-accent">0{index + 1}</span><h3 className="mt-3 font-display text-xl font-semibold">{service.title}</h3><p className="mt-2 text-sm leading-6 text-muted">{service.description}</p></article>)}
            </div>
            <div className="mt-7 rounded-2xl border border-line bg-surface p-6 sm:flex sm:items-center sm:justify-between"><div><h3 className="font-semibold">Need help preparing a film or its delivery assets?</h3><p className="mt-1 text-sm text-muted">Tell us the title, required work and target delivery destination.</p></div><Link to="/contact" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline sm:mt-0">Enquire about Media Services →</Link></div>
          </div>
        </section>

        <section id="licensing" className="border-b border-line bg-surface py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Film rights & licensing</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">A film licence is more than a platform name.</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-muted">Bridge organises title-specific licensing discussions around the exact rights being offered or requested. A deal is not confirmed until the required evidence, approvals and written agreement are complete.</p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Content", "Feature films, series and other eligible screen content."],
                ["Platform & media", "SVOD, TVOD, AVOD, FAST, broadcast, theatrical and other agreed uses."],
                ["Rights scope", "Territory, language, exclusivity, licence window and permitted uses."],
                ["Commercial terms", "Fixed fee, minimum guarantee or revenue share, as agreed."],
              ].map(([title, description]) => <article key={title} className="rounded-xl border border-line bg-white p-5"><h3 className="font-semibold">{title}</h3><p className="mt-2 text-sm leading-6 text-muted">{description}</p></article>)}
            </div>
            <div className="mt-7 rounded-2xl border border-line bg-white p-6 sm:flex sm:items-center sm:justify-between"><div><h3 className="font-semibold">Have a film to license, or looking to acquire content?</h3><p className="mt-1 text-sm text-muted">Start a title-specific licensing enquiry. No platform acceptance or revenue is guaranteed.</p></div><Link to="/contact" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline sm:mt-0">Discuss a Licensing Deal →</Link></div>
          </div>
        </section>

        <section id="destinations" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Distribution & streaming destinations</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Deliver to an authorised destination.</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-muted">Crayons Bridge manages title-specific rights and delivery authorisation. Crayons Loop is the owned consumer streaming destination. External platform review, acceptance and commercial arrangements remain subject to each platform and the relevant agreements.</p>
            <div className="mt-7 grid gap-4 md:grid-cols-2">
              <article className="flex items-center gap-4 rounded-2xl border border-line bg-surface p-5"><img src="/brand/crayons-loop-logo.png" alt="Crayons Loop" className="max-h-14 w-28 object-contain" loading="lazy"/><div><h3 className="font-semibold">Crayons Loop</h3><p className="mt-1 text-sm text-muted">Owned consumer streaming destination.</p><a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="mt-2 inline-flex text-sm font-semibold text-accent underline">Visit Loop ↗</a></div></article>
              <article className="flex items-center gap-4 rounded-2xl border border-line bg-surface p-5"><div className="grid h-14 w-28 shrink-0 place-items-center rounded-xl border border-line bg-white text-center text-xs font-bold">BOOKMYSHOW</div><div><h3 className="font-semibold">BookMyShow</h3><p className="mt-1 text-sm text-muted">External destination reference; no acceptance is implied.</p><a href="https://in.bookmyshow.com/" target="_blank" rel="noreferrer" className="mt-2 inline-flex text-sm font-semibold text-accent underline">Visit BookMyShow ↗</a></div></article>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="border-b border-line bg-surface py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6"><h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">From film submission to authorised delivery.</h2><div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{WORKFLOW_STEPS.map((step) => <article key={step.step} className="rounded-xl border border-line bg-white p-5"><span className="font-mono text-xs font-bold text-accent">{step.step}</span><h3 className="mt-3 font-display text-lg font-semibold">{step.title}</h3><p className="mt-2 text-sm leading-6 text-muted">{step.description}</p></article>)}</div></div>
        </section>

        <section id="audiences" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 text-center sm:px-6"><h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Start with what you need.</h2><p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-muted">Whether you own a film, manage a studio catalogue or acquire content, choose the relevant route into Bridge.</p><div className="mt-7 flex flex-wrap justify-center gap-3"><Link to="/signup" search={{ role: "creator" }}><Button className="rounded-full px-6">Film Owner / Creator</Button></Link><Link to="/signup" search={{ role: "studio" }}><Button variant="outline" className="rounded-full px-6">Production Studio</Button></Link><Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="rounded-full px-6">Content Buyer</Button></Link><Link to="/contact"><Button variant="outline" className="rounded-full px-6">Business Enquiry</Button></Link><Link to="/contact" search={{ intent: "investor" }}><Button variant="outline" className="rounded-full px-6">Request Investor Access</Button></Link></div></div>
        </section>
      </main>

      <footer className="bg-surface px-4 py-10 text-xs text-muted sm:px-6"><div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 sm:flex-row"><div><span className="font-semibold text-fg">Crayons Bridge</span><span className="mx-2 text-muted/40">·</span><span>© 2026 StreamVista OPC Pvt Ltd.</span></div><nav aria-label="Footer links" className="flex flex-wrap items-center gap-5"><Link to="/for-film-owners" className="hover:text-fg">Film Owners</Link><Link to="/for-studios" className="hover:text-fg">Studios</Link><Link to="/for-buyers" className="hover:text-fg">Buyers</Link><Link to="/film-licensing" className="hover:text-fg">Licensing</Link><Link to="/media-storage" className="hover:text-fg">Storage</Link><Link to="/privacy" className="hover:text-fg">Privacy</Link><Link to="/terms" className="hover:text-fg">Terms</Link><Link to="/contact" className="hover:text-fg">Contact</Link></nav></div></footer>
    </div>
  );
}

import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";
import { FeaturedTitlesSlider } from "@/components/bridge/featured-titles-slider";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Crayons Bridge | Film Rights, Licensing & Media Services" },
    { name: "description", content: "Featured films for licensing enquiries, plus creator, studio and buyer workspaces for film rights, licensing and media services." },
    { property: "og:title", content: "Crayons Bridge — Featured films for licensing" },
    { property: "og:description", content: "Explore featured titles and start a licensing enquiry with Crayons Bridge." },
    { property: "og:image", content: "/posters/jananam.jpg" },
  ] }),
  component: Home,
});

const SERVICES = [
  { title: "Film & Media Preparation", description: "Organise film and supporting media for professional use." },
  { title: "Master & Artwork Services", description: "Prepare film masters, trailers, posters and supporting materials." },
  { title: "Technical Media Review", description: "Review audio, video and subtitle materials against delivery requirements." },
  { title: "Subtitles & Dubbing", description: "Language localisation and dubbing coordination, subject to availability." },
  { title: "Media Delivery Support", description: "Prepare media for agreed distribution and streaming destinations." },
  { title: "Media Storage & Transfer", description: "Storage and transfer solutions for film and media projects." },
];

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
              <p className="bridge-hero-subcopy mx-auto mt-5 max-w-3xl text-base leading-7 text-muted sm:text-lg">Crayons Bridge brings film owners, production studios and content buyers together for film-related services, licensing enquiries and media opportunities.</p>
              <div className="bridge-hero-actions mt-8 flex flex-wrap items-center justify-center gap-3">
                <Link to="/signup" search={{ role: "creator" }}><Button className="h-11 rounded-full px-6 text-sm font-semibold">Submit a Film</Button></Link>
                <Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="h-11 rounded-full px-6 text-sm font-semibold">Buyer Access</Button></Link>
                <a href="#services" className="px-3 py-3 text-sm font-semibold text-muted hover:text-fg">Explore Media Services ↓</a>
              </div>
              <div className="mx-auto mt-10 grid max-w-4xl grid-cols-1 gap-3 text-left sm:grid-cols-3" aria-label="Products and pricing">
                <Link to="/signup" search={{ role: "creator" }} className="rounded-2xl border border-line bg-surface p-4 transition hover:border-accent"><span className="flex items-center justify-between gap-2"><strong className="text-sm">Story / Concept</strong><span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-fg">{storyFeeQ.data ? `${storyFeeQ.data.feeLabel} / submission` : "Per submission"}</span></span><span className="mt-1 block text-xs leading-5 text-muted">Creators: one payment, one submission credit for Bridge review.</span></Link>
                <Link to="/signup" search={{ role: "creator" }} className="rounded-2xl border border-line bg-surface p-4 transition hover:border-accent"><span className="flex items-center justify-between gap-2"><strong className="text-sm">Submit Finished Film</strong><span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">Review-based</span></span><span className="mt-1 block text-xs leading-5 text-muted">Super Admin review, then Loop, Buyers and Investors.</span></Link>
                <a href="#services" className="rounded-2xl border border-line bg-surface p-4 transition hover:border-accent"><span className="flex items-center justify-between gap-2"><strong className="text-sm">Media Services</strong><span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">Quote on enquiry</span></span><span className="mt-1 block text-xs leading-5 text-muted">Master, QC, subtitles, delivery and storage, priced per project.</span></a>
              </div>
              <p className="mt-5 text-xs text-muted">Platform access and service fulfilment are subject to eligibility, review, availability and applicable agreements.</p>
            </div>
          </div>
        </section>

        <FeaturedTitlesSlider />

        <section id="platform" className="border-b border-line bg-surface py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">One platform, distinct workspaces</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">What can you do with Crayons Bridge?</h2><p className="mt-3 text-sm leading-7 text-muted">Dedicated access for filmmakers, production studios and content buyers.</p></div>
            <div className="mt-9 grid gap-4 lg:grid-cols-3">
              <article className="flex flex-col rounded-2xl border border-line bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wide text-accent">For filmmakers & rights owners</p><h3 className="mt-3 font-display text-2xl font-semibold">Creator Workspace</h3><p className="mt-3 flex-1 text-sm leading-6 text-muted">Manage your film information and explore professional media and licensing opportunities.</p><Link to="/signup" search={{ role: "creator" }} className="mt-6 text-sm font-semibold text-accent hover:underline">Start as Creator →</Link></article>
              <article className="flex flex-col rounded-2xl border border-line bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wide text-accent">For production houses</p><h3 className="mt-3 font-display text-2xl font-semibold">Studio Workspace</h3><p className="mt-3 flex-1 text-sm leading-6 text-muted">Organise your production projects and explore services for your studio.</p><Link to="/signup" search={{ role: "studio" }} className="mt-6 text-sm font-semibold text-accent hover:underline">Create Studio Workspace →</Link></article>
              <article className="flex flex-col rounded-2xl border border-line bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wide text-accent">For OTT & content acquisition teams</p><h3 className="mt-3 font-display text-2xl font-semibold">Buyer Workspace</h3><p className="mt-3 flex-1 text-sm leading-6 text-muted">Connect with us about content acquisition and licensing opportunities.</p><Link to="/signup" search={{ role: "buyer" }} className="mt-6 text-sm font-semibold text-accent hover:underline">Request Buyer Access →</Link></article>
            </div>
          </div>
        </section>

        <section id="services" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Media services</p><h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Practical services for film and media delivery.</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-muted">Explore services for film and media projects. Service availability and project scope are confirmed individually.</p>
            <div className="mt-9 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {SERVICES.map((service, index) => <article key={service.title} className="rounded-2xl border border-line bg-surface p-6"><span className="font-mono text-xs text-accent">0{index + 1}</span><h3 className="mt-3 font-display text-xl font-semibold">{service.title}</h3><p className="mt-2 text-sm leading-6 text-muted">{service.description}</p></article>)}
            </div>
            <div className="mt-7 rounded-2xl border border-line bg-surface p-6 sm:flex sm:items-center sm:justify-between"><div><h3 className="font-semibold">Need help preparing a film or its delivery assets?</h3><p className="mt-1 text-sm text-muted">Tell us what your project needs.</p></div><Link to="/contact" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline sm:mt-0">Enquire about Media Services →</Link></div>
          </div>
        </section>

        <section id="licensing" className="border-b border-line bg-surface py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Film licensing</p>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Explore film and content opportunities.</h2>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-muted">Connect with Crayons Bridge to discuss offering or acquiring films and other screen content.</p>
            <div className="mt-7 rounded-2xl border border-line bg-white p-6 sm:flex sm:items-center sm:justify-between">
              <div><h3 className="font-semibold">Interested in a licensing opportunity?</h3><p className="mt-1 text-sm text-muted">Contact our team to start a conversation.</p></div>
              <Link to="/contact" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline sm:mt-0">Contact Crayons Bridge →</Link>
            </div>
          </div>
        </section>

        <section id="destinations" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Streaming destination</p>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Discover Crayons Loop.</h2>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-muted">Explore our owned consumer streaming destination.</p>
            <div className="mt-7 rounded-2xl border border-line bg-surface p-6 sm:flex sm:items-center sm:justify-between">
              <div className="flex items-center gap-4"><img src="/brand/crayons-loop-logo.png" alt="Crayons Loop" className="max-h-14 w-28 object-contain" loading="lazy"/><div><h3 className="font-semibold">Crayons Loop</h3><p className="mt-1 text-sm text-muted">Our streaming destination.</p></div></div>
              <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="mt-4 inline-flex text-sm font-semibold text-accent underline sm:mt-0">Visit Crayons Loop ↗</a>
            </div>
          </div>
        </section>

        <section id="audiences" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 text-center sm:px-6"><h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Start with what you need.</h2><p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-muted">Choose the right way to connect with Crayons Bridge.</p><div className="mt-7 flex flex-wrap justify-center gap-3"><Link to="/signup" search={{ role: "creator" }}><Button className="rounded-full px-6">Film Owner / Creator</Button></Link><Link to="/signup" search={{ role: "studio" }}><Button variant="outline" className="rounded-full px-6">Production Studio</Button></Link><Link to="/signup" search={{ role: "buyer" }}><Button variant="outline" className="rounded-full px-6">Content Buyer</Button></Link><Link to="/contact"><Button variant="outline" className="rounded-full px-6">Business Enquiry</Button></Link><Link to="/contact"><Button variant="outline" className="rounded-full px-6">Request Investor Access</Button></Link></div></div>
        </section>
      </main>

      <footer className="bg-surface px-4 py-10 text-xs text-muted sm:px-6"><div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 sm:flex-row"><div><span className="font-semibold text-fg">Crayons Bridge</span><span className="mx-2 text-muted/40">·</span><span>© 2026 StreamVista OPC Pvt Ltd.</span></div><nav aria-label="Footer links" className="flex flex-wrap items-center gap-5"><Link to="/for-film-owners" className="hover:text-fg">Film Owners</Link><Link to="/for-studios" className="hover:text-fg">Studios</Link><Link to="/for-buyers" className="hover:text-fg">Buyers</Link><Link to="/film-licensing" className="hover:text-fg">Licensing</Link><Link to="/media-storage" className="hover:text-fg">Storage</Link><Link to="/privacy" className="hover:text-fg">Privacy</Link><Link to="/terms" className="hover:text-fg">Terms</Link><Link to="/contact" className="hover:text-fg">Contact</Link></nav></div></footer>
    </div>
  );
}

import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";
import { getPublicStoryConceptFee } from "@/lib/bridge/story-concept-api";

export const Route = createFileRoute("/")({ component: Home });

const SERVICES = [
  { name: "Cloud Storage", service: "cloud-storage", line: "Secure primary and recovery vaults, checksum-verified." },
  { name: "DIT Agent", service: "dit-agent", line: "Camera-card manifests, verified copies and DIT sign-off." },
  { name: "Mastering & QC", service: "mastering", line: "Streaming copies, technical review and delivery preparation." },
  { name: "Post-production", service: "post-production", line: "Edit, colour, sound, subtitles and tracked delivery." },
] as const;

function Home() {
  const { user, isPending } = useCurrentUserState();
  const storyFeeQ = useQuery({
    queryKey: ["public-story-fee"],
    queryFn: () => getPublicStoryConceptFee(),
    retry: 1,
    staleTime: 5 * 60 * 1000,
  });
  const sessionQ = useQuery({
    queryKey: ["bridge-session", user?.id],
    queryFn: () => getBridgeSession(),
    enabled: !isPending && Boolean(user),
    retry: false,
  });

  if (isPending || (user && sessionQ.isPending)) {
    return <main className="grid min-h-screen place-items-center bg-white p-6"><p className="text-sm text-muted">Opening workspace…</p></main>;
  }
  if (user) {
    if (sessionQ.data?.home) return <Navigate to={sessionQ.data.home as any} replace />;
    if (!sessionQ.data?.profile) return <Navigate to="/onboarding" replace />;
  }

  const feeLabel = storyFeeQ.data
    ? `${storyFeeQ.data.feeLabel} + applicable GST / submission`
    : "Price confirmed before payment";

  return (
    <div className="min-h-screen bg-white text-fg antialiased selection:bg-accent/20">
      <header className="sticky top-0 z-40 border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3 sm:px-6">
          <BrandMark />
          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-sm font-medium text-muted md:flex">
            <a href="#start" className="hover:text-fg">Start</a>
            <a href="#production" className="hover:text-fg">Production</a>
            <a href="#services" className="hover:text-fg">Services</a>
            <Link to="/pricing" className="hover:text-fg">Pricing</Link>
            <Link to="/film-licensing" className="hover:text-fg">Licensing</Link>
            <a href="https://crayonsloop.in/" className="hover:text-fg">Loop ↗</a>
          </nav>
          <SignedOut>
            <div className="flex shrink-0 items-center gap-2">
              <Link to="/login" className="px-2 py-2 text-sm font-medium text-muted hover:text-fg">Sign in</Link>
              <Link to="/signup"><Button size="sm" className="h-10 rounded-full px-5 text-sm font-semibold">Create account</Button></Link>
            </div>
          </SignedOut>
        </div>
      </header>

      <main>
        <section className="border-b border-line bg-[#f7fbfd]">
          <div className="mx-auto grid max-w-6xl gap-8 px-5 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.2fr_.8fr] lg:items-end lg:py-24">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-accent/20 bg-white px-3 py-1.5 text-xs font-semibold uppercase tracking-[.16em] text-accent">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" /> Film business, made clearer
              </p>
              <p className="mt-7 text-sm font-semibold text-muted">CRAYONS BRIDGE · PRODUCTION · RIGHTS · WORLDWIDE LICENSING</p>
              <h1 className="mt-4 max-w-3xl font-display text-4xl font-semibold leading-[1.06] tracking-tight sm:text-6xl">
                Your film. A confirmed stage. Worldwide opportunities.
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-7 text-muted sm:text-lg">
                Submit your story or finished film. Plan production, prepare media and manage every next step in one connected workspace.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link to="/signup" search={{ role: "creator" }}>
                  <Button className="h-12 w-full rounded-full px-7 text-base font-semibold sm:w-auto">Start a submission</Button>
                </Link>
                <Link to="/contact" search={{ audience: "buyer" }}>
                  <Button variant="outline" className="h-12 w-full rounded-full border-line-strong bg-white px-7 text-base font-semibold sm:w-auto">Buyer access</Button>
                </Link>
              </div>
              <p className="mt-4 text-xs text-muted">Free creator account · Clear submission pricing · Private rights and buyer workspace</p>
            </div>
            <aside className="rounded-2xl border border-line bg-white p-6 sm:p-7">
              <p className="text-xs font-semibold uppercase tracking-[.16em] text-accent">One connected process</p>
              <ol className="mt-5 space-y-4">
                <li className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-bold text-accent">01</span><div><p className="font-semibold">Submit</p><p className="mt-0.5 text-sm text-muted">Share your story or finished film.</p></div></li>
                <li className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-bold text-accent">02</span><div><p className="font-semibold">Review & prepare</p><p className="mt-0.5 text-sm text-muted">Track review, production and media stages.</p></div></li>
                <li className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-bold text-accent">03</span><div><p className="font-semibold">Connect</p><p className="mt-0.5 text-sm text-muted">Approved opportunities move to the right audience.</p></div></li>
              </ol>
            </aside>
          </div>
        </section>

        <section id="start" className="mx-auto max-w-6xl px-5 py-14 sm:px-6 sm:py-16">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-accent">Start here</p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Choose what you’re bringing.</h2>
            <p className="mt-2 text-muted">Simple entry points. Your private workspace handles the rest.</p>
          </div>
          <div className="mt-7 grid gap-3 md:grid-cols-3">
            <article className="flex flex-col rounded-2xl border border-line p-5 sm:p-6">
              <p className="text-xs font-semibold text-accent">{feeLabel}</p>
              <h3 className="mt-3 font-display text-xl font-semibold">Story / Concept</h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-muted">Submit an original story, concept or screenplay for consideration.</p>
              <Link to="/signup" search={{ role: "creator" }} className="mt-5"><Button className="h-11 w-full rounded-full">Submit a story</Button></Link>
            </article>
            <article className="flex flex-col rounded-2xl border border-line p-5 sm:p-6">
              <p className="text-xs font-semibold text-muted">Review-based · No submission fee</p>
              <h3 className="mt-3 font-display text-xl font-semibold">Finished Film</h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-muted">Submit your completed film for review and potential distribution opportunities.</p>
              <Link to="/signup" search={{ role: "creator" }} className="mt-5"><Button variant="outline" className="h-11 w-full rounded-full">Submit a film</Button></Link>
            </article>
            <article className="flex flex-col rounded-2xl border border-line p-5 sm:p-6">
              <p className="text-xs font-semibold text-muted">Scoped quotation</p>
              <h3 className="mt-3 font-display text-xl font-semibold">Production</h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-muted">Planning, on-set coordination, DIT, post-production and final delivery.</p>
              <Link to="/contact" search={{ service: "production" }} className="mt-5"><Button variant="outline" className="h-11 w-full rounded-full">Discuss a project</Button></Link>
            </article>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
            <span className="mr-1 text-muted">Access for:</span>
            <Link to="/signup" search={{ role: "creator" }} className="rounded-full border border-line px-4 py-2 font-medium hover:border-accent">Creators</Link>
            <Link to="/signup" search={{ role: "studio" }} className="rounded-full border border-line px-4 py-2 font-medium hover:border-accent">Studios</Link>
            <Link to="/contact" search={{ audience: "buyer" }} className="rounded-full border border-line px-4 py-2 font-medium hover:border-accent">Buyers</Link>
            <Link to="/contact" search={{ audience: "investor" }} className="rounded-full border border-line px-4 py-2 font-medium hover:border-accent">Request Investor Access</Link>
          </div>
        </section>

        <section id="production" className="border-y border-line bg-[#f7fbfd]">
          <div className="mx-auto grid max-w-6xl gap-8 px-5 py-12 sm:px-6 sm:py-14 lg:grid-cols-[.8fr_1.2fr] lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[.16em] text-accent">Production & media</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">From set to screen. Without the clutter.</h2>
              <p className="mt-3 text-sm leading-6 text-muted">A clear workflow for production teams, filmmakers and rights owners. Scope is confirmed before work begins.</p>
              <Link to="/contact" search={{ service: "production" }} className="mt-5 inline-flex text-sm font-semibold text-accent hover:underline">Discuss your project →</Link>
            </div>
            <div id="services" className="grid gap-3 sm:grid-cols-2">
              {SERVICES.map((service) => (
                <article key={service.name} className="rounded-xl border border-line bg-white p-4">
                  <h3 className="font-semibold">{service.name}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted">{service.line}</p>
                  <Link to="/contact" search={{ service: service.service }} className="mt-3 inline-flex text-xs font-semibold text-accent">Request a quote →</Link>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto flex max-w-6xl flex-col gap-5 px-5 py-12 sm:px-6 sm:py-14 md:flex-row md:items-center md:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-accent">Public cinema</p>
            <h2 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">Films on Loop. Business on Bridge.</h2>
            <p className="mt-2 text-sm leading-6 text-muted">Discover released films on Crayons Loop. Submissions, rights reviews, buyer terms and investor discussions stay private inside authorised Bridge workspaces.</p>
          </div>
          <a href="https://crayonsloop.in/" className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-brand-navy px-6 text-sm font-semibold text-white hover:bg-brand-deep">Explore Crayons Loop ↗</a>
        </section>

        <section className="border-t border-line bg-[#f7fbfd]">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-10 sm:px-6 sm:py-12 sm:flex-row sm:items-center sm:justify-between">
            <div><h2 className="font-display text-2xl font-semibold">Your next project starts here.</h2><p className="mt-1 text-sm text-muted">Create a free account and continue when you’re ready.</p></div>
            <Link to="/signup"><Button className="h-11 rounded-full px-6">Create account</Button></Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line px-5 py-8 text-sm text-muted sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="flex flex-col items-center gap-2 sm:items-start"><BrandMark /><p>© 2026 StreamVista OPC Pvt Ltd.</p></div>
          <nav aria-label="Footer links" className="flex flex-wrap justify-center gap-x-5 gap-y-2">
            <a href="https://crayonsloop.in/" className="hover:text-fg">Crayons Loop ↗</a>
            <Link to="/services" className="hover:text-fg">Services</Link>
            <Link to="/pricing" className="hover:text-fg">Pricing</Link>
            <Link to="/privacy" className="hover:text-fg">Privacy</Link>
            <Link to="/terms" className="hover:text-fg">Terms</Link>
            <Link to="/contact" className="hover:text-fg">Contact</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

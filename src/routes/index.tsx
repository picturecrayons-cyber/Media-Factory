import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";


export const Route = createFileRoute("/")({ component: Home });

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Upload",
    description: "Add masters and supporting assets.",
  },
  {
    step: "02",
    title: "QC",
    description: "Review technical readiness.",
  },
  {
    step: "03",
    title: "Rights",
    description: "Manage ownership and availability.",
  },
  {
    step: "04",
    title: "License",
    description: "Manage screeners and deals.",
  },
  {
    step: "05",
    title: "Deliver",
    description: "Authorize secure distribution.",
  },
  {
    step: "06",
    title: "Earn",
    description: "Track revenue activity.",
  },
];


type PublicFilm = { id: string; title: string; language: string; year: number; label: string };
const PUBLIC_FILMS: PublicFilm[] = [
  { id: "cb8c141dc72d727a53a4f35d8851e100", title: "Jananam 1947 Pranayam Thudarunnu", language: "Malayalam", year: 2024, label: "Malayalam cinema" },
  { id: "f15e0a5385aaf8365f6ad730de747da0", title: "Pranayam 1947", language: "Telugu", year: 2024, label: "Telugu edition" },
  { id: "858f0ec5a11bc9acd2e9c20266541a3", title: "Malayalakkara Residency", language: "Malayalam", year: 2014, label: "Malayalam cinema" },
];

function FeaturedFilmCarousel() {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setActive((current) => (current + 1) % PUBLIC_FILMS.length), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const film = PUBLIC_FILMS[active];
  const previous = PUBLIC_FILMS[(active + PUBLIC_FILMS.length - 1) % PUBLIC_FILMS.length];
  const next = PUBLIC_FILMS[(active + 1) % PUBLIC_FILMS.length];
  return (
    <section aria-labelledby="featured-films-title" className="overflow-hidden border-b border-[#29251f] bg-[#11100f] py-12 text-white sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#c9a96e]">Crayons Pictures · Film showcase</p>
            <h2 id="featured-films-title" className="mt-2 font-display text-3xl font-semibold sm:text-4xl">Featured Films</h2>
            <p className="mt-2 text-sm text-white/60">Discover films represented in the Bridge catalogue.</p>
          </div>
          <Link to="/films" className="text-sm font-semibold text-[#e0c18a] hover:underline">Explore all films →</Link>
        </div>
        <div className="mt-8 grid gap-4 md:grid-cols-[1fr_minmax(0,2fr)_1fr] md:items-center">
          <div className="hidden min-h-56 flex-col justify-center rounded-2xl border border-white/10 bg-white/[0.03] p-6 opacity-60 md:flex">
            <span className="text-[10px] uppercase tracking-[0.2em] text-[#c9a96e]">Previous</span>
            <p className="mt-4 font-display text-xl font-semibold">{previous.title}</p>
            <p className="mt-2 text-xs text-white/50">{previous.language} · {previous.year}</p>
          </div>
          <article className="relative flex min-h-[310px] flex-col justify-between overflow-hidden rounded-3xl border border-[#8c744b]/50 bg-[radial-gradient(ellipse_at_top_right,_rgba(171,132,73,0.25),_transparent_55%),linear-gradient(145deg,#29231b,#11100f_65%)] p-7 sm:min-h-[350px] sm:p-10">
            <div aria-hidden="true" className="absolute -right-12 -top-12 h-56 w-56 rounded-full border border-[#c9a96e]/20" />
            <div className="relative">
              <span className="inline-flex rounded-full border border-[#c9a96e]/50 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#e0c18a]">{film.label}</span>
              <p className="mt-7 text-xs uppercase tracking-[0.18em] text-white/55">Crayons Pictures · {film.language} · {film.year}</p>
              <h3 className="mt-3 max-w-xl font-display text-3xl font-semibold leading-tight sm:text-5xl">{film.title}</h3>
            </div>
            <div className="relative mt-8 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2" aria-label={`Slide ${active + 1} of ${PUBLIC_FILMS.length}`}>
                {PUBLIC_FILMS.map((item, index) => <button key={item.id} type="button" onClick={() => setActive(index)} aria-label={`Show ${item.title}`} aria-current={active === index ? "true" : undefined} className={`h-1.5 rounded-full transition-all ${active === index ? "w-9 bg-[#e0c18a]" : "w-3 bg-white/30"}`} />)}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setActive((active + PUBLIC_FILMS.length - 1) % PUBLIC_FILMS.length)} aria-label="Previous film" className="grid h-10 w-10 place-items-center rounded-full border border-white/25 hover:border-[#e0c18a]">←</button>
                <button type="button" onClick={() => setActive((active + 1) % PUBLIC_FILMS.length)} aria-label="Next film" className="grid h-10 w-10 place-items-center rounded-full border border-white/25 hover:border-[#e0c18a]">→</button>
              </div>
            </div>
          </article>
          <div className="hidden min-h-56 flex-col justify-center rounded-2xl border border-white/10 bg-white/[0.03] p-6 opacity-60 md:flex">
            <span className="text-[10px] uppercase tracking-[0.2em] text-[#c9a96e]">Next</span>
            <p className="mt-4 font-display text-xl font-semibold">{next.title}</p>
            <p className="mt-2 text-xs text-white/50">{next.language} · {next.year}</p>
          </div>
        </div>
        <p className="mt-4 text-center text-[11px] text-white/40">Catalogue showcase only · Streaming and playback are provided by Crayons Loop after separate authorization.</p>
      </div>
    </section>
  );
}

function Home() {
  const { user, isPending } = useCurrentUserState();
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

  return (
    <div className="min-h-screen bg-white text-fg antialiased selection:bg-accent/20 selection:text-fg">
      <header className="sticky top-0 z-50 border-b border-line bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-5 px-5 py-3.5 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-6 lg:gap-8">
            <BrandMark />
          </div>

          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-sm font-medium text-muted md:flex"><Link to="/films" className="hover:text-fg">Films</Link><a href="#how-it-works" className="hover:text-fg">How it works</a><a href="#our-productions" className="hover:text-fg">Our Productions</a><a href="https://crayonsloop.in" target="_blank" rel="noreferrer" className="hover:text-fg">Crayons Loop OTT ↗</a></nav>
          <div className="flex items-center gap-3 text-sm">
            <SignedOut>
              <Link to="/signup">
                <Button size="sm" className="rounded-full px-4 py-1.5 text-xs font-semibold shadow-xs">
                  Create account
                </Button>
              </Link>
            </SignedOut>
          </div>
        </div>
      </header>

      <main>
        <section className="bridge-home-hero border-b border-line bg-white">
          <div className="mx-auto max-w-7xl px-5 py-14 text-center sm:px-6 sm:py-16 lg:py-20">
            <div className="mx-auto max-w-5xl">
              <div className="mx-auto flex justify-center">
                <BrandMark className="text-3xl sm:text-4xl lg:text-5xl" />
              </div>
              <h1 className="bridge-hero-copy mx-auto mt-8 max-w-4xl font-display text-[2.45rem] font-semibold leading-[1.02] tracking-[-0.04em] text-fg sm:text-5xl lg:text-[3.9rem]">
                One bridge from content to market.
              </h1>
              <p className="bridge-hero-subcopy mx-auto mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg">
                Prepare. Protect. License. Deliver.
              </p>

              <div className="bridge-hero-actions mt-7 flex flex-wrap items-center justify-center gap-3 sm:mt-8">
                <Link to="/signup">
                  <Button className="h-11 rounded-full px-6 text-sm font-semibold shadow-xs">
                    Create account
                  </Button>
                </Link>
                <Link to="/login" className="px-2 text-sm font-semibold text-muted hover:text-fg transition-colors">Sign in</Link>
              </div>
            </div>
          </div>
        </section>

        <FeaturedFilmCarousel />

        <section id="our-productions" className="border-b border-line bg-[#171513] py-12 text-white sm:py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#c9a96e]">Crayons Pictures</p><h2 className="mt-2 font-display text-3xl font-semibold sm:text-4xl">Our Productions</h2><p className="mt-2 text-sm text-white/60">A selection from the film catalogue.</p></div>
              <Link to="/films" className="text-sm font-semibold text-[#e0c18a] hover:underline">View film catalogue →</Link>
            </div>
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              {PUBLIC_FILMS.map((film) => (
                <Link key={film.id} to="/films/$id" params={{ id: film.id }} className="rounded-2xl border border-white/10 bg-white/[0.035] p-5 transition hover:border-[#9d8155]/70">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#c9a96e]">{film.language} · {film.year}</p>
                  <h3 className="mt-3 font-display text-xl font-semibold leading-snug">{film.title}</h3>
                  <p className="mt-5 text-xs font-semibold text-[#e0c18a]">View film profile →</p>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="border-b border-line bg-surface/50 py-10 sm:py-12">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
                From upload to delivery.
              </h2>
            </div>

            <div className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {WORKFLOW_STEPS.map((step, idx) => (
                <div
                  key={step.step}
                  className="bridge-workflow-card flex min-h-40 flex-col justify-between bg-surface p-5"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-accent">{step.step}</span>
                      {idx < WORKFLOW_STEPS.length - 1 ? (
                        <span className="hidden lg:inline text-faint text-xs">→</span>
                      ) : null}
                    </div>
                    <h3 className="mt-3 font-display text-lg font-semibold text-fg">
                      {step.title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">{step.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="creators" className="border-b border-line bg-surface py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
                Built for the media business.
              </h2>
            </div>

            <div className="mt-10 grid gap-6 lg:grid-cols-2 xl:grid-cols-4">
              <div className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8">
                <div>
                  <h3 className="font-display text-2xl font-semibold text-fg">
                    Creators
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted">
                    Manage your titles from upload to delivery.
                  </p>
                </div>
                <div className="mt-8 pt-5 border-t border-line">
                  <Link
                    to="/signup"
                    search={{ role: "creator" }}
                    className="inline-flex items-center text-xs font-semibold text-accent hover:underline"
                  >
                    Start as Creator →
                  </Link>
                </div>
              </div>

              <div
                id="studios"
                className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"
              >
                <div>
                  <h3 className="font-display text-2xl font-semibold text-fg">
                    Studios
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted">
                    Manage catalogs, teams and rights.
                  </p>
                </div>
                <div className="mt-8 pt-5 border-t border-line">
                  <Link
                    to="/signup"
                    search={{ role: "studio" }}
                    className="inline-flex items-center text-xs font-semibold text-accent hover:underline"
                  >
                    Create Studio Workspace →
                  </Link>
                </div>
              </div>

              <div
                id="investors"
                className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"
              >
                <div>
                  <h3 className="font-display text-2xl font-semibold text-fg">Investors</h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted">
                    Track approved title participation and investment records.
                  </p>
                </div>
                <div className="mt-8 pt-5 border-t border-line">
                  <Link
                    to="/contact"
                    className="inline-flex items-center text-xs font-semibold text-accent hover:underline"
                  >
                    Request Investor Access →
                  </Link>
                </div>
              </div>

              <div
                id="buyers"
                className="flex flex-col justify-between rounded-3xl border border-line bg-elevated p-7 sm:p-8"
              >
                <div>
                  <h3 className="font-display text-2xl font-semibold text-fg">
                    Buyers
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted">
                    Discover titles and manage licensing.
                  </p>
                </div>
                <div className="mt-8 pt-5 border-t border-line">
                  <Link
                    to="/signup"
                    search={{ role: "buyer" }}
                    className="inline-flex items-center text-xs font-semibold text-accent hover:underline"
                  >
                    Explore Buyer Access →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="border-b border-line bg-surface/50 py-12 sm:py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 rounded-2xl border border-line bg-surface p-6 sm:p-8">
              <div>
                <h3 className="font-display text-xl font-semibold text-fg">
                  From rights to audience.
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted max-w-2xl">
                  Crayons Bridge manages rights, licensing and distribution authorization. Crayons
                  Loop is the consumer streaming experience.
                </p>
              </div>


            </div>
          </div>
        </section>

        <section className="border-b border-line bg-surface py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
                Ready to move your content forward?
              </h2>
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <Link to="/signup">
                  <Button className="h-11 rounded-full px-6 text-sm font-semibold shadow-xs">
                    Create account
                  </Button>
                </Link>
                <Link to="/login">
                  <Button
                    variant="outline"
                    className="h-11 rounded-full border-line px-6 text-sm font-semibold hover:border-line-strong"
                  >
                    Sign in
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-surface py-10 px-4 sm:px-6 text-xs text-muted">
        <div className="mx-auto max-w-7xl flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <span className="font-semibold text-fg">Crayons Bridge</span>
            <span className="mx-2 text-muted/40">·</span>
            <span>© 2026 StreamVista OPC Pvt Ltd.</span>
          </div>

          <nav
            aria-label="Footer Legal and External Links"
            className="flex flex-wrap items-center gap-5 text-xs text-muted"
          >
            <Link to="/privacy" className="hover:text-fg transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-fg transition-colors">
              Terms
            </Link>
            <Link to="/contact" className="hover:text-fg transition-colors">
              Contact
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

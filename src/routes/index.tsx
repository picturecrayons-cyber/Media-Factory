import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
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
                    Investor workspace is private and available only by invitation from a Crayons Bridge Super Admin.
                  </p>
                </div>
                <div className="mt-8 pt-5 border-t border-line">
                  <Link
                    to="/contact"
                    className="inline-flex items-center text-xs font-semibold text-accent hover:underline"
                  >
                    Private invitation only →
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

        <section id="products-services" className="border-b border-line bg-white py-14 sm:py-18">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Products & services</p>
                <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">The work behind every release.</h2>
                <p className="mt-3 text-sm leading-relaxed text-muted">Choose the support your title needs. Scope, availability, approved pricing and applicable tax are confirmed before any order or payment.</p>
              </div>
              <Link to="/contact" className="inline-flex min-h-10 items-center text-sm font-semibold text-accent transition-colors hover:text-fg">Discuss a requirement <span aria-hidden="true" className="ml-2">↗</span></Link>
            </div>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { title: "Prepare & master", items: ["Content preparation", "Video mastering", "Audio mastering", "Format conversion"] },
                { title: "Quality & rights", items: ["Technical QC", "Re-QC and correction", "Rights / legal review"] },
                { title: "Localize & package", items: ["Subtitle translation", "Subtitle correction", "Dubbing", "OTT / app / store packaging"] },
                { title: "Deliver & archive", items: ["Buyer delivery", "OTT / app / broadcaster delivery", "Digital / theatrical delivery", "Master archive & transfer"] },
              ].map((group) => (
                <article key={group.title} className="group rounded-2xl border border-line bg-surface p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-sm">
                  <h3 className="font-display text-lg font-semibold text-fg">{group.title}</h3>
                  <ul className="mt-4 space-y-2.5">
                    {group.items.map((item) => <li key={item} className="flex items-start gap-2 text-sm text-muted"><span aria-hidden="true" className="mt-1 text-accent">↗</span><span>{item}</span></li>)}
                  </ul>
                  <Link to="/contact" className="mt-5 inline-flex text-xs font-semibold text-accent transition-colors hover:text-fg">Request scope & quote →</Link>
                </article>
              ))}
            </div>
            <p className="mt-5 text-xs leading-relaxed text-muted">No fixed prices are displayed until Finance activates a verified rate and tax configuration. A request is not an order; payment is collected only against a confirmed quote.</p>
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

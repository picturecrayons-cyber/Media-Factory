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
              <Link to="/login" className="px-2 text-xs font-semibold text-muted transition-colors hover:text-fg">
                Sign in
              </Link>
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

        <section id="products" className="border-b border-line bg-white py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">StreamVista product suite</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
                Products that connect production, rights and audiences.
              </h2>
              <p className="mt-4 text-sm leading-7 text-muted sm:text-base">
                A connected media workflow, from production and verified media assets to rights-led
                licensing, secure delivery and streaming.
              </p>
            </div>

            <div className="mt-9 grid gap-5 lg:grid-cols-3">
              <article className="flex flex-col rounded-3xl border border-line bg-surface p-7 sm:p-8">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Rights & distribution platform</p>
                <h3 className="mt-4 font-display text-2xl font-semibold text-fg">Crayons Bridge</h3>
                <p className="mt-3 flex-1 text-sm leading-7 text-muted">
                  The B2B workspace for film and media owners to submit titles, organize assets and
                  ownership evidence, complete review workflows, manage licensing and authorize delivery.
                </p>
                <Link to="/signup" className="mt-7 inline-flex items-center text-sm font-semibold text-accent hover:underline">
                  Create a Bridge account →
                </Link>
              </article>

              <article className="flex flex-col rounded-3xl border border-line bg-surface p-7 sm:p-8">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Production & media operations</p>
                <h3 className="mt-4 font-display text-2xl font-semibold text-fg">Production & DIT</h3>
                <p className="mt-3 flex-1 text-sm leading-7 text-muted">
                  Production coordination and digital-imaging workflows for camera-card ingest,
                  media verification, asset handover and production records.
                </p>
                <Link to="/studio-dit" className="mt-7 inline-flex items-center text-sm font-semibold text-accent hover:underline">
                  Open Production & DIT →
                </Link>
              </article>

              <article className="flex flex-col rounded-3xl border border-line bg-surface p-7 sm:p-8">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Consumer streaming</p>
                <h3 className="mt-4 font-display text-2xl font-semibold text-fg">Crayons Loop</h3>
                <p className="mt-3 flex-1 text-sm leading-7 text-muted">
                  The audience-facing streaming experience. Titles reach viewers through Loop only
                  after the required Bridge rights, review and publication authorizations.
                </p>
                <a href="https://crayonsloop.in/" className="mt-7 inline-flex items-center text-sm font-semibold text-accent hover:underline" target="_blank" rel="noreferrer">
                  Visit Crayons Loop →
                </a>
              </article>
            </div>
          </div>
        </section>

        <section id="services" className="border-b border-line bg-surface/50 py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Services</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
                Practical services across the media lifecycle.
              </h2>
              <p className="mt-4 text-sm leading-7 text-muted sm:text-base">
                Support for creators, studios and rights-holders as projects move from preparation
                to commercially authorized distribution.
              </p>
            </div>

            <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <article className="rounded-2xl border border-line bg-elevated p-6">
                <h3 className="font-display text-lg font-semibold text-fg">Film onboarding</h3>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Title metadata, credits, master and artwork intake, and submission preparation.
                </p>
              </article>
              <article className="rounded-2xl border border-line bg-elevated p-6">
                <h3 className="font-display text-lg font-semibold text-fg">Media QC & DIT</h3>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Technical review, media integrity checks, asset verification and production handover.
                </p>
              </article>
              <article className="rounded-2xl border border-line bg-elevated p-6">
                <h3 className="font-display text-lg font-semibold text-fg">Rights & licensing</h3>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Ownership evidence, rights availability, licensing terms and approval workflows.
                </p>
              </article>
              <article className="rounded-2xl border border-line bg-elevated p-6">
                <h3 className="font-display text-lg font-semibold text-fg">Distribution & delivery</h3>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Buyer coordination, authorized media delivery and distribution status tracking.
                </p>
              </article>
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-4">
              <Link to="/contact" className="inline-flex items-center text-sm font-semibold text-accent hover:underline">
                Discuss a project or service →
              </Link>
              <Link to="/signup" className="inline-flex items-center text-sm font-semibold text-muted hover:text-fg">
                Join Crayons Bridge →
              </Link>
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
              <a
                href="https://crayonsloop.in/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center justify-center rounded-full border border-line px-5 py-3 text-sm font-semibold text-fg transition hover:border-accent hover:text-accent"
              >
                Open Crayons Loop ↗
              </a>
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
            <span className="mx-2 text-muted/40">·</span>
            <span>Crayons Bridge v1.0.0</span>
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

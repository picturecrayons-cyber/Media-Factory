import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { SignedOut } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getBridgeSession } from "@/lib/bridge/session";

export const Route = createFileRoute("/")({ component: Home });

const SERVICES = [
  "Film submissions",
  "Story & concept submissions",
  "Secure media storage",
  "Technical QC",
  "Rights & legal review",
  "Film licensing",
  "Buyer access",
  "Investor opportunities",
  "Authorized delivery",
  "Loop publishing authorization",
  "Payments & reports",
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
    <main className="min-h-screen bg-white text-fg antialiased">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <BrandMark />
          <div className="flex items-center gap-3 text-sm">
            <SignedOut>
              <Link to="/login" className="font-semibold text-muted hover:text-fg">Sign in</Link>
              <Link to="/signup"><Button size="sm" className="rounded-full px-4">Create account</Button></Link>
            </SignedOut>
          </div>
        </div>
      </header>
      <section className="border-b border-line bg-surface/40">
        <div className="mx-auto max-w-6xl px-5 py-16 text-center sm:py-20">
          <BrandMark className="mx-auto" />
          <h1 className="mx-auto mt-7 max-w-3xl font-display text-4xl font-semibold tracking-tight sm:text-6xl">One bridge from content to market.</h1>
          <p className="mt-4 text-base text-muted sm:text-lg">Prepare. Protect. License. Deliver.</p>
          <div className="mt-7 flex items-center justify-center gap-4">
            <Link to="/signup"><Button className="rounded-full px-6">Create account</Button></Link>
            <Link to="/login" className="text-sm font-semibold text-muted hover:text-fg">Sign in</Link>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-5 py-12 sm:py-16">
        <h2 className="font-display text-2xl font-semibold sm:text-3xl">Our Services</h2>
        <ul className="mt-6 grid gap-x-10 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {SERVICES.map((service) => (
            <li key={service} className="flex items-center gap-3 border-b border-line py-3 text-sm font-medium">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              {service}
            </li>
          ))}
        </ul>
      </section>
      <section className="border-t border-line bg-surface/40">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-5 px-5 py-8">
          <div>
            <h2 className="font-display text-xl font-semibold">Crayons Bridge</h2>
            <p className="mt-1 text-sm text-muted">B2B film business platform</p>
          </div>
          <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="text-sm font-semibold text-accent hover:underline">Crayons Loop ↗</a>
        </div>
      </section>
      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-7 text-xs text-muted">
        <span>© 2026 StreamVista OPC Pvt Ltd.</span>
        <nav aria-label="Legal links" className="flex gap-5">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/contact">Contact</Link>
        </nav>
      </footer>
    </main>
  );
}

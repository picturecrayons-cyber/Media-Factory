import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/partners/muvi")({
  component: MuviPartnerPage,
});

const CATEGORIES = [
  "Content licensing",
  "Subtitle and dubbing",
  "System integration",
  "Ad monetization",
  "Live production",
];

function MuviPartnerPage() {
  return (
    <main className="min-h-screen bg-white text-fg">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-6 lg:px-8">
          <Link to="/" className="font-display text-lg font-semibold tracking-tight">Crayons Bridge</Link>
          <Link to="/" className="text-sm font-medium text-muted hover:text-fg">Back to Bridge</Link>
        </div>
      </header>

      <section className="border-b border-line bg-surface">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-6 lg:px-8 lg:py-24">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Technology &amp; studio infrastructure</p>
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <div className="grid h-16 w-28 place-items-center rounded-2xl border border-line bg-white">
              <span className="text-2xl font-bold tracking-tight">Muvi</span>
            </div>
            <span className="rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-muted">Muvi Certified · Marketplace listing</span>
          </div>
          <h1 className="mt-8 max-w-4xl font-display text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">Crayons Bridge × Muvi</h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-muted">A partner connection bringing content supply, licensing workflows and streaming technology into the wider media ecosystem.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="https://www.muvi.com/marketplace/partners/crayons-bridge/" target="_blank" rel="noreferrer">
              <Button className="rounded-full px-6">View official Muvi listing ↗</Button>
            </a>
            <a href="https://www.muvi.com/" target="_blank" rel="noreferrer">
              <Button variant="outline" className="rounded-full border-line px-6">Visit Muvi ↗</Button>
            </a>
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-12 px-5 py-14 sm:px-6 lg:grid-cols-[1.3fr_0.7fr] lg:px-8 lg:py-20">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">Partner profile</p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight">Connecting content with distribution opportunities</h2>
          <p className="mt-5 text-base leading-8 text-muted">Muvi’s marketplace profile describes Crayons Bridge as a master distribution and syndication hub connecting creators with buyers across satellite, OTT and digital platforms. The listing highlights a curated catalogue of South Indian cinema and multilingual content, and describes licensing frameworks intended to be clean and non-sublicensable.</p>
          <p className="mt-4 text-sm leading-7 text-muted">The catalogue, title availability, rights, territories and commercial terms are subject to title-level verification and separate written authorization. This profile does not itself grant content rights or authorize publication, sublicensing or delivery.</p>

          <div className="mt-10">
            <h3 className="font-display text-xl font-semibold">Partner ecosystem capabilities</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {CATEGORIES.map((category) => (
                <div key={category} className="rounded-2xl border border-line bg-surface px-5 py-4 text-sm font-medium">{category}</div>
              ))}
            </div>
          </div>
        </div>

        <aside className="h-fit rounded-3xl border border-line bg-surface p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">Official marketplace reference</p>
          <h3 className="mt-3 font-display text-2xl font-semibold">Crayons Bridge on Muvi</h3>
          <p className="mt-3 text-sm leading-7 text-muted">Read the partner description and access the content-offering references directly on Muvi’s website.</p>
          <a className="mt-5 inline-flex text-sm font-semibold text-accent underline underline-offset-4" href="https://www.muvi.com/marketplace/partners/crayons-bridge/" target="_blank" rel="noreferrer">Open Muvi partner listing ↗</a>
          <div className="my-6 border-t border-line" />
          <p className="text-xs leading-6 text-muted">Partner listing and referral relationship are represented as described on the linked Muvi marketplace page. This page does not imply an exclusive arrangement, guaranteed referrals, or an active technical integration unless separately confirmed.</p>
        </aside>
      </section>

      <footer className="border-t border-line bg-surface px-5 py-8 text-xs text-muted">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <span>© 2026 StreamVista OPC Pvt Ltd · Crayons Bridge</span>
          <Link to="/" className="font-semibold hover:text-fg">Return to Bridge</Link>
        </div>
      </footer>
    </main>
  );
}

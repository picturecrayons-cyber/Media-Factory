import { Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";

export type SeoLandingProps = {
  eyebrow: string;
  title: string;
  description: string;
  audience: string;
  sections: Array<{ title: string; body: string }>;
  steps: string[];
  cta: string;
};

export function SeoLandingPage(props: SeoLandingProps) {
  return (
    <main className="min-h-screen bg-white text-fg">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-6">
          <BrandMark />
          <Link to="/" className="text-sm font-semibold text-muted hover:text-fg">Crayons Bridge home</Link>
        </div>
      </header>
      <section className="border-b border-line bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6 sm:py-20">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{props.eyebrow}</p>
          <h1 className="mt-4 max-w-4xl font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">{props.title}</h1>
          <p className="mt-5 max-w-3xl text-base leading-8 text-muted sm:text-lg">{props.description}</p>
          <p className="mt-4 max-w-3xl text-sm leading-7 text-muted">{props.audience}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/contact"><Button className="rounded-full px-6">{props.cta}</Button></Link>
            <Link to="/" className="inline-flex items-center px-3 text-sm font-semibold text-muted hover:text-fg">Explore Crayons Bridge</Link>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
        <h2 className="font-display text-2xl font-semibold sm:text-3xl">How Crayons Bridge supports this work</h2>
        <div className="mt-7 grid gap-4 md:grid-cols-2">
          {props.sections.map((section, index) => (
            <article key={section.title} className="rounded-2xl border border-line bg-white p-6">
              <p className="font-mono text-xs text-accent">0{index + 1}</p>
              <h3 className="mt-3 font-display text-xl font-semibold">{section.title}</h3>
              <p className="mt-2 text-sm leading-7 text-muted">{section.body}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="border-y border-line bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-14 sm:px-6">
          <h2 className="font-display text-2xl font-semibold sm:text-3xl">A clear path through the workflow</h2>
          <ol className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {props.steps.map((step, index) => (
              <li key={step} className="rounded-xl border border-line bg-white p-5">
                <span className="font-mono text-xs font-semibold text-accent">STEP 0{index + 1}</span>
                <p className="mt-2 text-sm leading-6">{step}</p>
              </li>
            ))}
          </ol>
          <p className="mt-7 max-w-3xl text-xs leading-6 text-muted">Services, pricing, turnaround and destination acceptance are confirmed individually. A listing or enquiry is not a licence, delivery approval or guarantee of revenue.</p>
        </div>
      </section>
      <footer className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-8 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <span>© 2026 StreamVista OPC Pvt Ltd · Crayons Bridge</span>
        <nav className="flex flex-wrap gap-x-5 gap-y-1"><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/contact">Contact</Link></nav>
      </footer>
    </main>
  );
}

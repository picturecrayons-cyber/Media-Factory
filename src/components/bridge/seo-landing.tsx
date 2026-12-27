import { Link } from "@tanstack/react-router";
import { PublicShell } from "@/components/bridge/public-catalogue";
import { Button } from "@/components/ui/button";

export type SeoLandingProps = {
  eyebrow: string;
  title: string;
  description: string;
  audience: string;
  sections: Array<{ title: string; body: string }>;
  steps: string[];
  cta: string;
  /** Scoped enquiry context so the contact form opens already filled
   *  in for this page's audience/service — never a blank generic form. */
  ctaSearch?: { audience?: string; service?: string; product?: string };
  /** Direct destination (e.g. the buyer dashboard) instead of the contact form. */
  ctaHref?: string;
  secondaryCta?: string;
  secondaryHref?: string;
};

// SEO landings use the one public shell (same header/footer/nav as
// home, services and pricing) and one scoped next step.
export function SeoLandingPage(props: SeoLandingProps) {
  return (
    <PublicShell bare>
      <section className="border-b border-line bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-6 sm:py-20">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{props.eyebrow}</p>
          <h1 className="mt-4 max-w-4xl font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">{props.title}</h1>
          <p className="mt-5 max-w-3xl text-base leading-8 text-muted sm:text-lg">{props.description}</p>
          <p className="mt-4 max-w-3xl text-sm leading-7 text-muted">{props.audience}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            {props.ctaHref ? (
              <a href={props.ctaHref}><Button className="rounded-full px-6">{props.cta}</Button></a>
            ) : (
              <Link to="/contact" search={props.ctaSearch ?? {}}><Button className="rounded-full px-6">{props.cta}</Button></Link>
            )}
            {props.secondaryCta && props.secondaryHref ? (
              <a href={props.secondaryHref} className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent hover:text-accent">{props.secondaryCta}</a>
            ) : null}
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
          <h2 className="font-display text-2xl font-semibold sm:text-3xl">How it works</h2>
          <ol className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {props.steps.map((step, index) => (
              <li key={step} className="rounded-xl border border-line bg-white p-5">
                <span className="font-mono text-xs font-semibold text-accent">STEP 0{index + 1}</span>
                <p className="mt-2 text-sm leading-6">{step}</p>
              </li>
            ))}
          </ol>
          <p className="mt-7 max-w-3xl text-xs leading-6 text-muted">Services, pricing and turnaround are confirmed individually in writing. An enquiry is not a licence, delivery approval or guarantee of revenue.</p>
        </div>
      </section>
    </PublicShell>
  );
}

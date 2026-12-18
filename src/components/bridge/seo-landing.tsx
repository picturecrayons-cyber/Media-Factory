import { Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";

export type SeoLandingProps = {
  eyebrow: string; title: string; description: string; audience: string;
  sections: Array<{ title: string; body: string }>;
  steps: string[]; cta: string;
};

export function SeoLandingPage(props: SeoLandingProps) {
  return (
    <div className="min-h-screen bg-white text-fg">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3 sm:px-6"><Link to="/" aria-label="Crayons Bridge home"><BrandMark /></Link><Link to="/" className="text-sm text-muted hover:text-fg">Home</Link></div>
      </header>
      <main>
        <section className="border-b border-line bg-surface"><div className="mx-auto max-w-5xl px-5 py-14 sm:px-6 sm:py-18"><p className="text-xs font-semibold uppercase tracking-wide text-accent">{props.eyebrow}</p><h1 className="mt-3 max-w-3xl font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">{props.title}</h1><p className="mt-4 max-w-2xl text-base leading-7 text-muted">{props.description}</p><p className="mt-3 max-w-2xl text-sm leading-6 text-muted">{props.audience}</p><div className="mt-7 flex flex-wrap gap-3"><Link to="/contact"><Button className="rounded-full px-6">{props.cta}</Button></Link><Link to="/" className="inline-flex items-center px-3 text-sm font-semibold text-muted">Explore Bridge</Link></div></div></section>
        <section className="mx-auto max-w-5xl px-5 py-12 sm:px-6"><h2 className="font-display text-2xl font-semibold">How Bridge supports this work</h2><div className="mt-6 divide-y divide-line border-y border-line">{props.sections.map((item,index)=><article key={item.title} className="grid gap-2 py-5 sm:grid-cols-[52px_1fr]"><span className="font-mono text-xs text-muted">0{index+1}</span><div><h3 className="font-semibold">{item.title}</h3><p className="mt-1 text-sm leading-6 text-muted">{item.body}</p></div></article>)}</div></section>
        <section className="border-y border-line bg-surface"><div className="mx-auto max-w-5xl px-5 py-12 sm:px-6"><h2 className="font-display text-2xl font-semibold">Workflow</h2><ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{props.steps.map((step,index)=><li key={step} className="border-t border-line py-4"><span className="font-mono text-xs text-muted">STEP 0{index+1}</span><p className="mt-2 text-sm leading-6">{step}</p></li>)}</ol><p className="mt-6 text-xs leading-5 text-muted">Services, pricing, turnaround and destination acceptance are confirmed individually. A listing or enquiry is not a licence, delivery approval or guarantee of revenue.</p></div></section>
      </main>
      <footer className="mx-auto flex max-w-5xl flex-col gap-3 px-5 py-7 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6"><span>© 2026 StreamVista OPC Pvt Ltd · Crayons Bridge</span><nav className="flex gap-4"><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/contact">Contact</Link></nav></footer>
    </div>
  );
}

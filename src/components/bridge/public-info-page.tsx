import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

type PublicInfoSection = {
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  content?: ReactNode;
};

export function PublicInfoPage({
  eyebrow = "Crayons Bridge",
  title,
  intro,
  sections,
  legalDraft = false,
}: {
  eyebrow?: string;
  title: string;
  intro: string;
  sections: PublicInfoSection[];
  legalDraft?: boolean;
}) {
  return (
    <main className="min-h-screen bg-white px-5 py-10 text-fg sm:px-6 sm:py-14">
      <article className="mx-auto max-w-4xl space-y-8 rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-10">
        <header className="space-y-4">
          <Link to="/" className="text-sm font-semibold text-accent">← Crayons Bridge</Link>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">{eyebrow} · StreamVista OPC Pvt Ltd.</p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
            <p className="mt-4 max-w-3xl text-sm leading-7 text-muted">{intro}</p>
          </div>
          {legalDraft ? (
            <div role="note" className="rounded-xl border border-amber-500/30 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
              <strong>Draft for legal review.</strong> This page is an operational draft and is not a legal opinion or confirmation of compliance. It must be reviewed and approved by qualified counsel before being treated as final policy.
            </div>
          ) : null}
        </header>
        <div className="space-y-7">
          {sections.map((section, index) => (
            <section key={section.title} className="space-y-3">
              <h2 className="font-display text-xl font-semibold text-fg">{section.title}</h2>
              {section.paragraphs?.map((paragraph) => <p key={paragraph} className="text-sm leading-7 text-muted">{paragraph}</p>)}
              {section.bullets?.length ? (
                <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-muted">
                  {section.bullets.map((item) => <li key={item}>{item}</li>)}
                </ul>
              ) : null}
              {section.content}
            </section>
          ))}
        </div>
        <nav aria-label="Related public pages" className="flex flex-wrap gap-x-5 gap-y-3 border-t border-line pt-6 text-sm font-semibold">
          <Link to="/legal" className="text-accent hover:underline">Legal Centre</Link>
          <Link to="/access" className="text-accent hover:underline">Account access</Link>
          <Link to="/help" className="text-accent hover:underline">Help & support</Link>
          <Link to="/contact" className="text-accent hover:underline">Contact</Link>
        </nav>
      </article>
    </main>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio workspace">
          <div className="mx-auto max-w-7xl space-y-8 pb-14">
            <section className="relative overflow-hidden rounded-3xl border border-line bg-surface p-6 sm:p-8">
              <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-accent/10 blur-3xl" />
              <div className="relative flex flex-wrap items-end justify-between gap-5">
                <div className="max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge</p>
                  <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your studio workspace</h2>
                  <p className="mt-2 text-sm text-muted sm:text-base">{actor.organizationName || actor.displayName}</p>
                </div>
                <Link to="/deliveries" className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold transition hover:border-accent">Updates & Deliveries <span className="ml-2" aria-hidden="true">↗</span></Link>
              </div>
              <div className="relative mt-7 grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-line bg-bg/70 p-4"><p className="text-sm text-muted">Films & titles</p><p className="mt-1 text-xs text-muted">Your authorized catalogue</p></div>
                <div className="rounded-2xl border border-line bg-bg/70 p-4"><p className="text-sm text-muted">Story / Concept</p><p className="mt-1 text-xs text-muted">Original productions pitching network</p></div>
                <div className="rounded-2xl border border-line bg-bg/70 p-4"><p className="text-sm text-muted">Production & DIT</p><p className="mt-1 text-xs text-muted">Media preparation and handover</p></div>
              </div>
            </section>

            <section aria-label="Bridge products" className="space-y-4">
              <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Crayons Bridge products</p><h3 className="mt-1 font-display text-2xl font-semibold">What would you like to work on?</h3></div>
              <div className="grid gap-4 md:grid-cols-3">
                <Link to="/submit-concept" className="group overflow-hidden rounded-2xl border border-line bg-surface transition hover:-translate-y-0.5 hover:border-accent">
                  <div className="flex h-36 items-end bg-gradient-to-br from-violet-950 via-indigo-900 to-slate-900 p-5"><span className="text-4xl text-white/90" aria-hidden="true">✦</span><span className="ml-auto text-xs font-semibold uppercase tracking-widest text-white/70">01</span></div>
                  <div className="p-5"><h4 className="font-display text-xl font-semibold">Story / Concept</h4><p className="mt-2 text-sm text-muted">Submit an original idea to the free pitching network.</p><span className="mt-4 inline-flex text-sm font-semibold text-accent">Explore this product →</span></div>
                </Link>
                <Link to="/submit-film" className="group overflow-hidden rounded-2xl border border-line bg-surface transition hover:-translate-y-0.5 hover:border-accent">
                  <div className="flex h-36 items-end bg-gradient-to-br from-cyan-950 via-slate-800 to-blue-950 p-5"><span className="text-4xl text-white/90" aria-hidden="true">▣</span><span className="ml-auto text-xs font-semibold uppercase tracking-widest text-white/70">02</span></div>
                  <div className="p-5"><h4 className="font-display text-xl font-semibold">Finished Film</h4><p className="mt-2 text-sm text-muted">Prepare your film package for QC, rights review and licensing.</p><span className="mt-4 inline-flex text-sm font-semibold text-accent">Submit a finished film →</span></div>
                </Link>
                <a href="#studio-dit" className="group overflow-hidden rounded-2xl border border-line bg-surface transition hover:-translate-y-0.5 hover:border-accent">
                  <div className="flex h-36 items-end bg-gradient-to-br from-emerald-950 via-slate-800 to-teal-950 p-5"><span className="text-4xl text-white/90" aria-hidden="true">▤</span><span className="ml-auto text-xs font-semibold uppercase tracking-widest text-white/70">03</span></div>
                  <div className="p-5"><h4 className="font-display text-xl font-semibold">DIT & Media</h4><p className="mt-2 text-sm text-muted">Register camera cards and manage verified media handover.</p><span className="mt-4 inline-flex text-sm font-semibold text-accent">Open DIT workspace ↓</span></div>
                </a>
              </div>
            </section>

            <section id="studio-titles" className="scroll-mt-24 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p><h3 className="mt-1 font-display text-2xl font-semibold">My Films</h3><p className="mt-1 text-sm text-muted">Open a film to continue its workspace.</p></div><Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">View all titles →</Link></div>
              <TitleList empty="Your film workspace is ready. Submit a finished film to get started." />
            </section>

            <section id="studio-concepts" className="scroll-mt-24 grid gap-5 lg:grid-cols-[0.8fr_1.2fr]">
              <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Original productions</p><h3 className="mt-2 font-display text-2xl font-semibold">Story / Concept</h3><p className="mt-2 text-sm leading-relaxed text-muted">A free submission path for original stories and concepts. Your submission remains separate from finished-film licensing and Loop publishing.</p><Link to="/submit-concept" className="mt-5 inline-flex min-h-10 items-center rounded-full bg-accent px-4 text-sm font-semibold text-bg">Submit a concept</Link></div>
              <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6"><h4 className="font-semibold">My submissions</h4><div className="mt-3"><MyStoryConcepts /></div></div>
            </section>

            <section id="studio-dit" className="scroll-mt-24 space-y-4 border-t border-line pt-7">
              <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Production workspace</p><h3 className="mt-1 font-display text-2xl font-semibold">DIT & Media Ingest</h3><p className="mt-1 max-w-3xl text-sm text-muted">Camera-card registration, media upload and Primary / Recovery verification for your authorized titles.</p></div>
              <DitAgentDesk actor={actor} />
            </section>

            <section className="grid gap-4 border-t border-line pt-7 md:grid-cols-2">
              <div><h3 className="font-display text-xl font-semibold">Updates & Deliveries</h3><p className="mt-2 text-sm text-muted">Follow service requests, authorized vendor work and delivery progress.</p><Link to="/deliveries" className="mt-3 inline-flex text-sm font-semibold text-accent">Open updates & deliveries →</Link></div>
              <div><h3 className="font-display text-xl font-semibold">Studio team</h3><p className="mt-2 text-sm text-muted">Manage team membership and authorized workspace access.</p><div className="mt-3"><StudioMemberDesk /></div></div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

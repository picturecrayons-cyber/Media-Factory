import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });
type Panel = "home" | "films" | "production" | "stories" | "team";
const PANELS: Array<{ id: Panel; label: string }> = [
  { id: "home", label: "Overview" },
  { id: "films", label: "My Films" },
  { id: "production", label: "Production & Storage" },
  { id: "stories", label: "Story / Concept" },
  { id: "team", label: "Team" },
];

function Studio() {
  const [panel, setPanel] = useState<Panel>("home");
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio">
          <div className="mx-auto flex min-h-[620px] max-w-7xl flex-col gap-4 overflow-hidden md:h-[calc(100dvh-9.5rem)] md:min-h-[620px]">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
              <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge</p><h2 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2></div>
              <Link to="/deliveries" className="inline-flex min-h-10 items-center rounded-full border border-line px-4 text-sm font-semibold transition hover:border-accent">Updates & Deliveries ↗</Link>
            </div>
            <nav aria-label="Studio workspace sections" className="flex shrink-0 flex-wrap gap-2 rounded-2xl border border-line bg-surface p-2">
              {PANELS.map((item) => <button key={item.id} type="button" onClick={() => setPanel(item.id)} aria-pressed={panel === item.id} className={`rounded-xl px-3 py-2 text-sm font-medium transition-all duration-200 ${panel === item.id ? "bg-accent text-bg shadow-sm" : "text-muted hover:bg-bg hover:text-fg"}`}>{item.label}</button>)}
            </nav>

            {panel === "home" ? (
              <section className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1.5fr_1fr]">
                <div className="flex min-h-0 flex-col gap-4">
                  <div className="grid grid-cols-3 gap-3">
                    <Link to="/submit-concept" className="group rounded-2xl border border-line bg-gradient-to-br from-violet-950 to-slate-900 p-4 text-white transition duration-200 hover:-translate-y-1 hover:shadow-xl"><span className="text-2xl" aria-hidden="true">✦</span><p className="mt-5 text-sm font-semibold">Story / Concept</p><p className="mt-1 text-xs text-white/70">Pitch an idea</p></Link>
                    <Link to="/submit-film" className="group rounded-2xl border border-line bg-gradient-to-br from-cyan-950 to-slate-900 p-4 text-white transition duration-200 hover:-translate-y-1 hover:shadow-xl"><span className="text-2xl" aria-hidden="true">▣</span><p className="mt-5 text-sm font-semibold">Finished Film</p><p className="mt-1 text-xs text-white/70">Submit a film</p></Link>
                    <button type="button" onClick={() => setPanel("production")} className="group rounded-2xl border border-line bg-gradient-to-br from-emerald-950 to-slate-900 p-4 text-left text-white transition duration-200 hover:-translate-y-1 hover:shadow-xl"><span className="text-2xl" aria-hidden="true">▤</span><p className="mt-5 text-sm font-semibold">Production</p><p className="mt-1 text-xs text-white/70">Media & storage</p></button>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-line bg-surface p-4">
                    <div className="flex items-center justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p><h3 className="font-display text-xl font-semibold">My Films</h3></div><button type="button" onClick={() => setPanel("films")} className="text-sm font-semibold text-accent">View all →</button></div>
                    <div className="mt-3 min-h-0 flex-1 overflow-hidden"><TitleList empty="Your film workspace is ready. Submit a finished film to begin." limit={3} compact /></div>
                  </div>
                </div>
                <div className="flex min-h-0 flex-col gap-4">
                  <section className="relative flex flex-1 flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface p-5">
                    <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-accent/15 blur-3xl" />
                    <div className="relative"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Business pulse</p><h3 className="mt-2 font-display text-2xl font-semibold">Your work. Your growth.</h3><p className="mt-2 max-w-sm text-sm text-muted">Verified earnings and licensing activity will appear here as payments are reconciled.</p></div>
                    <div className="relative mt-5 rounded-xl border border-dashed border-line-strong bg-bg/60 p-4">
                      <svg viewBox="0 0 320 112" role="img" aria-label="Illustration of an upward growth path, not live revenue data" className="h-28 w-full"><path d="M8 96H312" stroke="currentColor" opacity=".18" strokeDasharray="4 5"/><path d="M12 82 C55 78 66 52 105 62 S154 66 185 40 S240 45 305 12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="text-accent"/><path d="M286 12H305V31" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="text-accent"/><circle cx="105" cy="62" r="4" fill="currentColor" className="text-accent"/><circle cx="185" cy="40" r="4" fill="currentColor" className="text-accent"/></svg>
                      <p className="mt-2 text-center text-xs text-muted">Illustration only · verified earnings will appear here after payment reconciliation</p>
                    </div>
                  </section>
                  <section className="rounded-2xl border border-line bg-surface p-4">
                    <h3 className="font-semibold">Quick actions</h3><div className="mt-3 grid grid-cols-2 gap-2"><Link to="/submit-film" className="rounded-xl bg-accent px-3 py-3 text-center text-sm font-semibold text-bg transition hover:brightness-110">＋ Submit film</Link><Link to="/deliveries" className="rounded-xl border border-line px-3 py-3 text-center text-sm font-semibold transition hover:border-accent">Track delivery ↗</Link></div>
                  </section>
                </div>
              </section>
            ) : null}

            {panel === "films" ? <section className="min-h-0 flex-1 overflow-hidden rounded-2xl border border-line bg-surface p-4"><div className="mb-3 flex items-center justify-between"><h3 className="font-display text-xl font-semibold">My Films</h3><Link to="/workspace" className="text-sm font-semibold text-accent">Title workspace →</Link></div><div className="max-h-full overflow-y-auto pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"><TitleList empty="No films yet. Submit your first finished film." /></div></section> : null}
            {panel === "production" ? <section className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-line bg-surface p-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"><DitAgentDesk actor={actor} /></section> : null}
            {panel === "stories" ? <section className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-line bg-surface p-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"><div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Original productions</p><h3 className="font-display text-2xl font-semibold">Story / Concept</h3></div><Link to="/submit-concept" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">＋ Submit idea</Link></div><MyStoryConcepts /></section> : null}
            {panel === "team" ? <section className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-line bg-surface p-5"><h3 className="font-display text-xl font-semibold">Studio team</h3><p className="mt-1 text-sm text-muted">Workspace access and team members.</p><div className="mt-4"><StudioMemberDesk /></div></section> : null}
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

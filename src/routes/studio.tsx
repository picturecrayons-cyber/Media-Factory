import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio · Production & DIT" themeClassName="bridge-cinematic">
          <div className="mx-auto max-w-7xl space-y-7 pb-16">
            <header className="relative isolate overflow-hidden rounded-[28px] border border-white/10 bg-[radial-gradient(ellipse_at_top_right,_rgba(200,169,107,0.2),_transparent_42%),linear-gradient(135deg,#111b25_0%,#172532_58%,#0b1219_100%)] px-6 py-8 text-[#f4efe4] shadow-2xl shadow-black/20 sm:px-9 sm:py-10">
              <div className="pointer-events-none absolute -right-16 -top-20 h-72 w-72 rounded-full border border-[#c8a96b]/20" aria-hidden="true" />
              <div className="pointer-events-none absolute -right-4 -top-8 h-48 w-48 rounded-full border border-[#c8a96b]/15" aria-hidden="true" />
              <div className="relative max-w-3xl">
                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#d7bd87]">Crayons Bridge · Studio Operations</p>
                <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Production, from set to vault.</h2>
                <p className="mt-3 max-w-2xl text-sm leading-7 text-[#c0cbd2] sm:text-base">
                  One focused workspace for your finished films, camera-card intake and independently verified media copies.
                </p>
                <a href="#production-dit" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-[#d2b575] px-5 py-2.5 text-sm font-semibold text-[#111820] transition hover:bg-[#e1c78e]">
                  Open Production & DIT <span aria-hidden="true" className="ml-2">↓</span>
                </a>
              </div>
            </header>

            <section id="production-dit" className="scroll-mt-24 space-y-5 rounded-[24px] border border-line bg-surface p-4 shadow-xl shadow-black/10 sm:p-6">
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">Primary Studio Workflow</p>
                  <h3 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">Production & DIT</h3>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                    Register source-card manifests, ingest original camera media, and verify Primary and Recovery copies before operator sign-off.
                  </p>
                </div>
                <span className="rounded-full border border-line-strong px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">Manifest · SHA-256 · Dual copy</span>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="finished-films" className="scroll-mt-24 space-y-4 rounded-[24px] border border-line bg-surface p-4 shadow-xl shadow-black/10 sm:p-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">Studio Catalogue</p>
                  <h3 className="mt-1 font-display text-2xl font-semibold sm:text-3xl">Finished Films</h3>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                    Only genuine finished-film submissions belonging to this Studio account are shown. Story / Concept records and test fixtures stay out of this list.
                  </p>
                </div>
                <span className="rounded-full border border-line px-3 py-1.5 text-xs text-muted">Account-scoped</span>
              </div>
              <TitleList
                scopeKey={`${actor.userId}:${actor.organizationId ?? "no-organization"}`}
                empty="No finished films are currently available for this Studio account."
              />
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

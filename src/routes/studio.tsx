import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "productions" | "dit" | null;

const comingSoonModules = [
  ["Schedule", "Shared production and delivery calendar."],
  ["Statements", "Studio licensing statements and settlement reporting."],
  ["Insights", "Verified portfolio and performance analytics."],
] as const;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <StudioHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<StudioSection>(null);
  const cards: Array<{ title: string; description: string; to?: "/deliveries" | "/submit-film" | "/submit-concept" | "/account"; action?: () => void }> = [
    { title: "Studio Titles", description: "Finished films and story concepts.", action: () => setSection("titles") },
    { title: "Productions", description: "Production activity, DIT ingest and verified media handover.", action: () => setSection("productions") },
    { title: "DIT Agent", description: "Register camera-card manifests, verify copies and record DIT sign-off.", action: () => setSection("dit") },
    { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" as const },
    { title: "New Finished Film", description: "Submit a completed film.", to: "/submit-film" as const },
    { title: "Story / Concept", description: "Submit a story or concept.", to: "/submit-concept" as const },
    { title: "Account", description: "Manage the studio account.", to: "/account" as const },
  ];

  return (
    <div className="mx-auto max-w-6xl">
      <p className="mb-4 text-sm text-muted">{actor.organizationName || actor.displayName}</p>
      <NotificationsPanel actor={actor} />
      <section aria-label="Studio navigation" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => card.to ? (
          <Link key={card.title} to={card.to} className="min-h-28 rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
            <strong>{card.title}</strong><p className="mt-1 text-sm text-muted">{card.description}</p>
          </Link>
        ) : (
          <button key={card.title} type="button" onClick={card.action} className="min-h-28 rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
            <strong>{card.title}</strong><p className="mt-1 text-sm text-muted">{card.description}</p>
          </button>
        ))}
      </section>

      {section ? (
        <section className="mt-6 space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "productions" ? "Productions" : "DIT Agent"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
          </div>

          {section === "titles" ? <><TitleList empty="No finished films are currently returned for this studio account." /><MyChannelStatus /><MyStoryConcepts /></> : null}

          {section === "productions" ? (
            <div className="space-y-5">
              <div className="rounded-xl border border-line bg-surface p-4">
                <h3 className="font-semibold">Production activity</h3>
                <p className="mt-1 text-sm text-muted">Existing production-linked work is available through DIT ingest sessions. Each record remains scoped to the authenticated Studio organization.</p>
                <p className="mt-3 text-xs text-muted">Project milestones, call sheets and production scheduling are not yet connected. No milestone status is inferred from DIT or title status.</p>
                <button type="button" onClick={() => setSection("dit")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Open production ingest and verification</button>
              </div>
              <div>
                <h3 className="font-semibold">Other studio modules</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {comingSoonModules.map(([name, description]) => (
                    <article key={name} className="rounded-xl border border-dashed border-line p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-semibold">{name}</h4>
                        <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span>
                      </div>
                      <p className="mt-2 text-sm text-muted">{description}</p>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
        </section>
      ) : null}
    </div>
  );
}

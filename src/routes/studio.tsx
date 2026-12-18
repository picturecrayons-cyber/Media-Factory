import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "production" | "dit" | null;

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
    { title: "Production & DIT", description: "Production operations and media handover.", action: () => setSection("production") },
    { title: "DIT Agent", description: "Camera-card manifest, checksum evidence and sign-off.", action: () => setSection("dit") },
    { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" as const },
    { title: "New Finished Film", description: "Submit a completed film.", to: "/submit-film" as const },
    { title: "Story / Concept", description: "Submit a story or concept.", to: "/submit-concept" as const },
    { title: "Account", description: "Manage the studio account.", to: "/account" as const },
  ];
  return (
    <div className="mx-auto max-w-6xl">
      <p className="mb-4 text-sm text-muted">{actor.organizationName || actor.displayName}</p>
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
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "production" ? "Production & DIT" : "DIT Agent"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
          </div>
          {section === "titles" ? <><TitleList empty="No finished films are currently returned for this studio account." /><MyStoryConcepts /></> : null}
          {section === "production" ? <><StudioMemberDesk /><p className="text-sm text-muted">Production scheduling and project tracking remain unavailable until their dedicated modules are connected.</p></> : null}
          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
        </section>
      ) : null}
    </div>
  );
}

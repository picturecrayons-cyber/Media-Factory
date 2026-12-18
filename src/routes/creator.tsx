import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { BridgeDashboardCard } from "@/components/bridge/dashboard-card";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "titles" | "submissions" | null;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator dashboard">
          <CreatorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<CreatorSection>(null);
  const cards = [
    { title: "My Titles", description: "Open your authorized title workspace.", onClick: () => setSection("titles") },
    { title: "New Finished Film", description: "Submit a completed film.", to: "/submit-film" },
    { title: "Story / Concept", description: "Story submissions are currently available to Studio accounts only.", disabled: true },
    { title: "My Submissions", description: "Review titles submitted by your account.", onClick: () => setSection("submissions") },
    { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" },
    { title: "Account", description: "Manage your creator account.", to: "/account" },
  ];
  return (
    <div className="mx-auto max-w-6xl">
      <p className="mb-4 text-sm text-muted">{actor.displayName}</p>
      <section aria-label="Creator navigation" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => <BridgeDashboardCard key={card.title} {...card} />)}
      </section>
      {section ? (
        <section className="mt-6 space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
          </div>
          <TitleList empty="No title records are currently available for this account." />
          {section === "submissions" ? <MyStoryConcepts /> : null}
        </section>
      ) : null}
    </div>
  );
}

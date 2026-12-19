import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "titles" | "submissions" | null;

function storyCardDescription(access: Awaited<ReturnType<typeof getStoryConceptAccess>> | undefined): string {
  if (!access) return "Submit a story or concept for Bridge review.";
  if (!access.enabled) return "Story / Concept submissions are coming soon for creator accounts.";
  if (access.creditsAvailable > 0) return `${access.creditsAvailable} submission credit${access.creditsAvailable === 1 ? "" : "s"} available — submit your story or concept.`;
  return `Submit a story or concept for Bridge review — ${access.feeLabel} per submission.`;
}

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
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access"],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
  });
  const cards: Array<{ title: string; description: string; to?: "/submit-film" | "/submit-concept" | "/deliveries" | "/account"; action?: () => void; disabled?: boolean }> = [
    { title: "My Titles", description: "Open your authorized title workspace.", action: () => setSection("titles") },
    { title: "New Finished Film", description: "Submit a completed film.", to: "/submit-film" as const },
    { title: "Story / Concept", description: storyCardDescription(storyAccessQ.data), to: "/submit-concept" as const },
    { title: "My Submissions", description: "Review titles submitted by your account.", action: () => setSection("submissions") },
    { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" as const },
    { title: "Account", description: "Manage your creator account.", to: "/account" as const },
  ];
  return (
    <div className="mx-auto max-w-6xl">
      <p className="mb-4 text-sm text-muted">{actor.displayName}</p>
      <NotificationsPanel actor={actor} />
      <section aria-label="Creator navigation" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => card.to ? (
          <Link key={card.title} to={card.to} className="min-h-28 rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
            <strong>{card.title}</strong><p className="mt-1 text-sm text-muted">{card.description}</p>
          </Link>
        ) : card.disabled ? (
          <article key={card.title} aria-disabled="true" className="min-h-28 rounded-xl border border-dashed border-line bg-surface p-4 opacity-75">
            <strong>{card.title}</strong><p className="mt-1 text-sm text-muted">{card.description}</p>
          </article>
        ) : (
          <button key={card.title} type="button" onClick={card.action} className="min-h-28 rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
            <strong>{card.title}</strong><p className="mt-1 text-sm text-muted">{card.description}</p>
          </button>
        ))}
      </section>
      {section ? (
        <section className="mt-6 space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
          </div>
          <TitleList empty="No title records are currently available for this account." />
          {section === "submissions" ? <><MyChannelStatus /><MyStoryConcepts /></> : null}
        </section>
      ) : null}
    </div>
  );
}

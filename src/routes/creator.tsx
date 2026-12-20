import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { PrimaryNextStep } from "@/components/bridge/ia-clarity";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { MappedTitlesForMe } from "@/components/bridge/invitations-desk";
import { ManageList, SellingHero } from "@/components/bridge/dashboard-selling";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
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
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access"],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
  });
  return (
    <div className="mx-auto max-w-6xl">
      <p className="mb-3 text-sm text-muted">Welcome, {actor.displayName}</p>
      {section ? null : (<>
      <PrimaryNextStep title="Open your film" waitingOn="user"
        detail="Upload files and see what Bridge needs next — in one place."
        actionLabel="My Titles" onAction={() => setSection("titles")} />
      <NotificationsPanel actor={actor} />
      <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
      <FilmStatusCards />
      <MappedTitlesForMe heading="Mapped for you" />
      <RevenueCatalogue audience="creator" />
      <ManageList
        label="Manage your work"
        items={[
          { title: "My Titles", description: "Open your authorized title workspace.", action: () => setSection("titles") },
          { title: "My Submissions", description: "Review titles and story concepts submitted by your account.", action: () => setSection("submissions") },
          { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" },
          { title: "Account & Organisation", description: "Profile, organisation, GST, invoice and payout details.", to: "/account" },
        ]}
      />
      </>)}
      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to home</button>
          </div>
          <TitleList empty="No title records are currently available for this account." />
          {section === "submissions" ? <><MyChannelStatus /><MyStoryConcepts /></> : null}
        </section>
      ) : null}
    </div>
  );
}

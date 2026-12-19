import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { PrimaryNextStep } from "@/components/bridge/ia-clarity";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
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
      <NotificationsPanel actor={actor} />
      <PrimaryNextStep title="Your next step" waitingOn="user"
        detail="Submit a film or story, or open My Titles below. Anything Bridge sends you appears in Notifications above; anything waiting on Bridge is marked there."
        actionLabel="Submit a film" href="/submit-film" />
      <MappedTitlesForMe heading="Mapped for you" />
      <SellingHero story={storyAccessQ.data} />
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

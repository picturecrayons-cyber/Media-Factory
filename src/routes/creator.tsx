import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { MappedTitlesForMe } from "@/components/bridge/invitations-desk";
import { ManageList, SellingHero } from "@/components/bridge/dashboard-selling";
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
  const [showMore, setShowMore] = useState(false);
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access", actor.userId],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
    enabled: true,
  });
  return (
    <div className="bridge-dashboard mx-auto max-w-6xl">
      {section ? null : (<>
      <NotificationsPanel actor={actor} compact />
      <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
      <section aria-label="Secure media storage" className="mb-5 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Paid product</p>
          <h2 className="mt-1 font-display text-lg font-semibold">Secure Media Storage</h2>
          <p className="mt-1 text-sm text-muted">Choose storage for film masters, trailers, artwork and documents. Storage is purchased separately from metadata entry.</p>
        </div>
        <a href="/media-storage" className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">View storage options →</a>
      </section>
      <div className="mt-6">
        <button type="button" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}
          className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
          {showMore ? "Hide workspace tools ↑" : "More workspace tools ↓"}
        </button>
      </div>
      {showMore ? (<>
        <MappedTitlesForMe heading="Mapped for you" actor={actor} />
        <ManageList
          label="Manage your work"
          items={[
            { title: "My Films & IP", description: "Open your film and intellectual-property workspace.", action: () => setSection("titles") },
            { title: "My Submissions", description: "Track separate film and Story / Concept submissions.", action: () => setSection("submissions") },
            { title: "My Storage", description: "View paid storage options for your media and documents.", to: "/media-storage" },
            { title: "Title Documents & Rights", description: "Open title-scoped agreements and ownership documents from My Films & IP.", action: () => setSection("titles") },
            { title: "Deal Deliveries", description: "View authorised delivery activity.", to: "/deliveries" },
            { title: "Account", description: "Profile, organisation, invoices and payout details.", to: "/account" },
          ]}
        />
      </>) : null}
      </>)}
      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to home</button>
          </div>
          <TitleList empty="No title records are currently available for this account." actor={actor} />
          {section === "submissions" ? <><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}
        </section>
      ) : null}
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, safeTargetPath, sortNotifications } from "@/lib/bridge/notification-feed";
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
  const [showMore, setShowMore] = useState(false);
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access", actor.userId],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
    enabled: showMore,
  });
  const ownerNotificationsQ = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled: !actor.internalRole,
  });
  const nextOwnerAction = sortNotifications(ownerNotificationsQ.data?.notifications ?? [])
    .find((item) => isActionNeeded(item));
  return (
    <div className="bridge-dashboard mx-auto max-w-6xl">
      <p className="mb-3 text-sm text-muted">Welcome, {actor.displayName}</p>
      {section ? null : (<>
      {/* One next action only. Everything else stays hidden until asked. */}
      <PrimaryNextStep
        title={nextOwnerAction?.title ?? (ownerNotificationsQ.isPending ? "Checking your next step" : ownerNotificationsQ.isError ? "Unable to verify your next step" : "No action needed right now")}
        waitingOn={nextOwnerAction ? "user" : "system"}
        detail={nextOwnerAction?.message ?? (ownerNotificationsQ.isPending ? "Checking your current title and agreement status." : ownerNotificationsQ.isError ? "Refresh to verify the current agreement and document status." : "No owner action is currently pending. Bridge will notify you if that changes.")}
        actionLabel={nextOwnerAction?.ctaLabel ?? (ownerNotificationsQ.isError ? "Retry" : "My Titles")}
        href={nextOwnerAction ? safeTargetPath(nextOwnerAction.target_path) : undefined}
        onAction={() => ownerNotificationsQ.isError ? void ownerNotificationsQ.refetch() : setSection("titles")}
      />
      <NotificationsPanel actor={actor} />
      <FilmStatusCards actor={actor} />
      <div className="mt-6">
        <button type="button" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}
          className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
          {showMore ? "Hide services & account ↑" : "Services, submissions & account ↓"}
        </button>
      </div>
      {showMore ? (<>
        <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
        <MappedTitlesForMe heading="Mapped for you" actor={actor} />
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

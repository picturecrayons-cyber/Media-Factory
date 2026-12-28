import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, safeTargetPath, sortNotifications } from "@/lib/bridge/notification-feed";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { OwnerLoopRevenue } from "@/components/bridge/owner-loop-revenue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { CreatorSelfService } from "@/components/bridge/creator-self-service";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "library" | "submissions" | null;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator Self-Service">
          <CreatorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<CreatorSection>(null);
  const ownerNotificationsQ = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled: !actor.internalRole,
  });
  const nextOwnerAction = sortNotifications(ownerNotificationsQ.data?.notifications ?? [])
    .find((item) => isActionNeeded(item));

  return (
    <div className="bridge-dashboard mx-auto max-w-6xl space-y-5">
      {section ? null : (
        <>
          <section aria-label="Action required" className="rounded-2xl border border-accent/40 bg-surface p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                  {nextOwnerAction ? "Action required" : "Next step"}
                </p>
                <h2 className="mt-1 font-display text-lg font-semibold">
                  {nextOwnerAction?.title ?? (ownerNotificationsQ.isPending ? "Checking your films…" : ownerNotificationsQ.isError ? "Could not check your next step" : "No action required")}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {nextOwnerAction?.message ?? (ownerNotificationsQ.isPending ? " " : ownerNotificationsQ.isError ? "Try again to refresh your status." : "We’ll notify you when something needs your attention.")}
                </p>
              </div>
              {nextOwnerAction ? (
                <a href={safeTargetPath(nextOwnerAction.target_path)} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg">
                  View request →
                </a>
              ) : (
                <button type="button" onClick={() => ownerNotificationsQ.isError ? void ownerNotificationsQ.refetch() : setSection("library")} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold">
                  {ownerNotificationsQ.isError ? "Retry" : "My Library"}
                </button>
              )}
            </div>
          </section>
          <CreatorSelfService
            onOpenLibrary={() => setSection("library")}
            onOpenSubmissions={() => setSection("submissions")}
          />
          <NotificationsPanel actor={actor} hideActionItems />
          <FilmStatusCards actor={actor} />
          <OwnerLoopRevenue userId={actor.userId} />
        </>
      )}
      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "library" ? "My Library" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
              Back to Self-Service
            </button>
          </div>
          <TitleList empty="No title records are currently available for this account." actor={actor} />
          {section === "submissions" ? <><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}
        </section>
      ) : null}
    </div>
  );
}

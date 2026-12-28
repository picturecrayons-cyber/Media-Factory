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
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { CreatorSelfService } from "@/components/bridge/creator-self-service";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "library" | "submissions" | "productions" | "dit" | null;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Self-Service">
          <StudioHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<StudioSection>(null);
  const notificationsQ = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled: !actor.internalRole,
  });
  const nextAction = sortNotifications(notificationsQ.data?.notifications ?? [])
    .find((item) => isActionNeeded(item));

  return (
    <div className="bridge-dashboard mx-auto max-w-6xl space-y-5">
      <p className="text-sm text-muted">Welcome, {actor.organizationName || actor.displayName}</p>
      {section ? null : (
        <>
          <section aria-label="Action required" className="rounded-2xl border border-accent/40 bg-surface p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                  {nextAction ? "Action required" : "Next step"}
                </p>
                <h2 className="mt-1 font-display text-lg font-semibold">
                  {nextAction?.title ?? (notificationsQ.isPending ? "Checking your films…" : notificationsQ.isError ? "Could not check your next step" : "No action required")}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {nextAction?.message ?? (notificationsQ.isPending ? " " : notificationsQ.isError ? "Try again to refresh your status." : "Upload files, sign agreements and see what is next — in Studio Titles.")}
                </p>
              </div>
              {nextAction ? (
                <a href={safeTargetPath(nextAction.target_path)} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg">
                  View request →
                </a>
              ) : (
                <button type="button" onClick={() => notificationsQ.isError ? void notificationsQ.refetch() : setSection("library")} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold">
                  {notificationsQ.isError ? "Retry" : "Studio Library"}
                </button>
              )}
            </div>
          </section>
          <CreatorSelfService
            studio
            onOpenLibrary={() => setSection("library")}
            onOpenSubmissions={() => setSection("submissions")}
          />
          <NotificationsPanel actor={actor} />
          <FilmStatusCards actor={actor} />
          <OwnerLoopRevenue userId={actor.userId} />
        </>
      )}
      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">
              {section === "library" ? "Studio Library" : section === "submissions" ? "Studio Submissions" : section === "productions" ? "Productions" : "DIT Agent"}
            </h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
              Back to Self-Service
            </button>
          </div>
          {section === "library" ? <TitleList empty="No finished films are currently returned for this studio account." actor={actor} /> : null}
          {section === "submissions" ? <><TitleList empty="No finished films are currently returned for this studio account." actor={actor} /><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}
          {section === "productions" ? (
            <div className="rounded-xl border border-line bg-surface p-4">
              <h3 className="font-semibold">Production activity</h3>
              <p className="mt-1 text-sm text-muted">Existing production-linked work is available through DIT ingest sessions. Each record remains scoped to the authenticated Studio organization.</p>
              <p className="mt-3 text-xs text-muted">Project milestones, call sheets and production scheduling are not yet connected. No milestone status is inferred from DIT or title status.</p>
              <button type="button" onClick={() => setSection("dit")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">
                Open production ingest and verification
              </button>
            </div>
          ) : null}
          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
        </section>
      ) : null}
    </div>
  );
}

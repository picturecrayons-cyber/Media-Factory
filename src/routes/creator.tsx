import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, safeTargetPath, sortNotifications } from "@/lib/bridge/notification-feed";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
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
        <BridgeShell actor={actor} title="Workspace">
          <CreatorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function WorkspaceLink({ to, label, detail }: { to: string; label: string; detail: string }) {
  return (
    <Link to={to as never} className="group flex min-h-14 items-center justify-between gap-3 border-b border-line px-3 py-3 last:border-0 hover:bg-accent-soft/30">
      <span className="min-w-0">
        <strong className="block text-sm font-semibold">{label}</strong>
        <span className="block text-xs text-muted">{detail}</span>
      </span>
      <span aria-hidden="true" className="text-muted transition-transform group-hover:translate-x-0.5">→</span>
    </Link>
  );
}

function CreatorHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<CreatorSection>(null);
  const [showServices, setShowServices] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access", actor.userId],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
    enabled: showServices,
  });
  const ownerNotificationsQ = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled: !actor.internalRole,
  });
  const nextOwnerAction = sortNotifications(ownerNotificationsQ.data?.notifications ?? [])
    .find((item) => isActionNeeded(item));

  return (
    <div className="bridge-dashboard mx-auto grid max-w-6xl gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="min-w-0 space-y-5">
        {section ? null : (
          <>
            <section aria-label="Action centre" className="rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Action centre</p>
                <span className="text-xs text-muted">{ownerNotificationsQ.isPending ? "Syncing…" : nextOwnerAction ? "1 item needs attention" : "No pending actions"}</span>
              </div>
              {nextOwnerAction ? (
                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-semibold">{nextOwnerAction.title}</h2>
                    <p className="mt-1 max-w-2xl text-sm leading-5 text-muted">{nextOwnerAction.message}</p>
                  </div>
                  <a href={safeTargetPath(nextOwnerAction.target_path)} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-fg px-4 py-2 text-sm font-semibold text-bg">Open task <span aria-hidden="true" className="ml-2">→</span></a>
                </div>
              ) : (
                <p className="mt-2 text-sm text-muted">{ownerNotificationsQ.isError ? "Action status is unavailable." : ownerNotificationsQ.isPending ? "Checking your workspace…" : "Your workspace is up to date. New tasks will appear here."}</p>
              )}
              {ownerNotificationsQ.isError ? <button type="button" onClick={() => void ownerNotificationsQ.refetch()} className="mt-2 text-xs font-semibold text-accent underline">Retry sync</button> : null}
            </section>

            <FilmStatusCards actor={actor} />

            <section aria-label="Workspace shortcuts" className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Workspace</p>
                  <h2 className="mt-0.5 font-display text-lg font-semibold">Create and manage</h2>
                </div>
              </div>
              <div className="grid gap-0 sm:grid-cols-2">
                <Link to="/submit-film" className="flex min-h-24 flex-col justify-between border-b border-line p-4 transition hover:bg-accent-soft/30 sm:border-r">
                  <span className="text-sm font-semibold">Submit finished film</span>
                  <span className="text-xs text-muted">Start a review-based film submission <span aria-hidden="true">→</span></span>
                </Link>
                <Link to="/submit-concept" className="flex min-h-24 flex-col justify-between border-b border-line p-4 transition hover:bg-accent-soft/30">
                  <span className="text-sm font-semibold">Story / concept</span>
                  <span className="text-xs text-muted">Submit a new project idea <span aria-hidden="true">→</span></span>
                </Link>
              </div>
            </section>

            <details open={showActivity} onToggle={(event) => setShowActivity(event.currentTarget.open)} className="rounded-xl border border-line bg-surface">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                <span>Activity & notifications</span>
                <span className="text-xs font-normal text-muted">History and updates <span aria-hidden="true">⌄</span></span>
              </summary>
              <div className="border-t border-line p-3">
                <NotificationsPanel actor={actor} />
              </div>
            </details>

            <section aria-label="Services and account" className="overflow-hidden rounded-xl border border-line bg-surface">
              <button type="button" aria-expanded={showServices} onClick={() => setShowServices((value) => !value)} className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left">
                <span>
                  <strong className="block text-sm">Services, submissions & account</strong>
                  <span className="block text-xs text-muted">Optional tools, quotes and account management</span>
                </span>
                <span aria-hidden="true" className="text-muted">{showServices ? "−" : "+"}</span>
              </button>
              {showServices ? (
                <div className="border-t border-line p-4">
                  <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
                  <MappedTitlesForMe heading="Mapped for you" actor={actor} />
                  <RevenueCatalogue audience="creator" />
                </div>
              ) : null}
            </section>
          </>
        )}
        {section ? (
          <section className="space-y-4" aria-live="polite">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
              <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to workspace</button>
            </div>
            <TitleList empty="No title records are currently available for this account." actor={actor} />
            {section === "submissions" ? <><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}
          </section>
        ) : null}
      </div>

      {!section ? (
        <aside aria-label="Workspace navigation" className="h-fit overflow-hidden rounded-xl border border-line bg-surface lg:sticky lg:top-24">
          <div className="border-b border-line px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Navigation</p>
          </div>
          <WorkspaceLink to="/creator" label="Overview" detail="Workspace home" />
          <button type="button" onClick={() => setSection("titles")} className="group flex min-h-14 w-full items-center justify-between gap-3 border-b border-line px-3 py-3 text-left hover:bg-accent-soft/30">
            <span><strong className="block text-sm font-semibold">My titles</strong><span className="block text-xs text-muted">Films and title workspaces</span></span><span aria-hidden="true" className="text-muted">→</span>
          </button>
          <button type="button" onClick={() => setSection("submissions")} className="group flex min-h-14 w-full items-center justify-between gap-3 border-b border-line px-3 py-3 text-left hover:bg-accent-soft/30">
            <span><strong className="block text-sm font-semibold">My submissions</strong><span className="block text-xs text-muted">Films and story concepts</span></span><span aria-hidden="true" className="text-muted">→</span>
          </button>
          <WorkspaceLink to="/deliveries" label="Deliveries" detail="Authorized delivery activity" />
          <WorkspaceLink to="/account" label="Account & organisation" detail="Profile, billing and payout details" />
          <div className="p-3">
            <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="block rounded-lg border border-line px-3 py-2 text-xs font-semibold text-muted hover:text-fg">Open Crayons Loop ↗</a>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

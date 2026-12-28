import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, safeTargetPath, sortNotifications } from "@/lib/bridge/notification-feed";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { OwnerLoopRevenue } from "@/components/bridge/owner-loop-revenue";
import { ManageList, SellingHero } from "@/components/bridge/dashboard-selling";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import { TitleList } from "@/components/bridge/title-desk";
import { MySubmissions } from "@/components/bridge/my-submissions";
import { StudioMembersPanel } from "@/components/bridge/studio-members-panel";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "submissions" | "members" | "productions" | "dit" | null;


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
  const [showMore, setShowMore] = useState(false);
  const storyAccessQ = useQuery({ queryKey: ["story-concept-access", actor.userId], queryFn: () => getStoryConceptAccess(), retry: 1 });
  const notificationsQ = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled: !actor.internalRole,
  });
  const nextAction = sortNotifications(notificationsQ.data?.notifications ?? [])
    .find((item) => isActionNeeded(item));
  return (
    <div className="bridge-dashboard mx-auto max-w-6xl">
      <p className="mb-3 text-sm text-muted">Welcome, {actor.organizationName || actor.displayName}</p>
      {section ? null : (<>
      {/* Creator pattern: one real next step, notifications, film
          status — everything else collapsed behind More. */}
      <section aria-label="Action required" className="mb-4 rounded-2xl border border-accent/40 bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">{nextAction ? "Action required" : "Next step"}</p>
            <h2 className="mt-1 font-display text-lg font-semibold">{nextAction?.title ?? (notificationsQ.isPending ? "Checking your films…" : notificationsQ.isError ? "Could not check your next step" : "No action required")}</h2>
            <p className="mt-1 text-sm text-muted">{nextAction?.message ?? (notificationsQ.isPending ? " " : notificationsQ.isError ? "Try again to refresh your status." : "Upload files, sign agreements and see what is next — in Studio Titles.")}</p>
          </div>
          {nextAction ? (
            <a href={safeTargetPath(nextAction.target_path)} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg">View request →</a>
          ) : (
            <button type="button" onClick={() => notificationsQ.isError ? void notificationsQ.refetch() : setSection("titles")} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold">{notificationsQ.isError ? "Retry" : "Studio Titles"}</button>
          )}
        </div>
      </section>
      <NotificationsPanel actor={actor} />
      <FilmStatusCards actor={actor} />
      <OwnerLoopRevenue userId={actor.userId} />
      <SellingHero studio story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
      <div className="mt-6">
        <button type="button" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}
          className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
          {showMore ? "Hide services & account ↑" : "Services, productions & account ↓"}
        </button>
      </div>
      {showMore ? (<>
        <RevenueCatalogue audience="studio" />
        <ManageList
          label="Manage your studio"
          items={[
            { title: "Studio Titles", description: "Finished films and story concepts.", action: () => setSection("titles") },
            { title: "My Submissions", description: "Drafts, status, receipts and story concepts.", action: () => setSection("submissions") },
            ...(actor.membershipRole === "owner" || actor.membershipRole === "admin"
              ? [{ title: "Studio Members", description: "Assign Producer, DIT and Member roles.", action: () => setSection("members" as const) }]
              : []),
            { title: "Productions", description: "Production activity, DIT ingest and verified media handover.", action: () => setSection("productions") },
            { title: "DIT Agent", description: "Register camera-card manifests, verify copies and record DIT sign-off.", action: () => setSection("dit") },
            { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" },
            { title: "Account & Organisation", description: "Studio profile, organisation, GST, invoice and payout details.", to: "/account" },
          ]}
        />
      </>) : null}
      </>)}

      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "submissions" ? "My Submissions" : section === "members" ? "Studio Members" : section === "productions" ? "Productions" : "DIT Agent"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to home</button>
          </div>

          {section === "titles" ? <TitleList empty="No finished films are currently returned for this studio account." actor={actor} /> : null}
          {section === "submissions" ? <MySubmissions actor={actor} /> : null}
          {section === "members" ? <StudioMembersPanel actor={actor} /> : null}

          {section === "productions" ? (
            <div className="space-y-5">
              <div className="rounded-xl border border-line bg-surface p-4">
                <h3 className="font-semibold">Production activity</h3>
                <p className="mt-1 text-sm text-muted">Existing production-linked work is available through DIT ingest sessions. Each record remains scoped to the authenticated Studio organization.</p>
                <p className="mt-3 text-xs text-muted">Project milestones, call sheets and production scheduling are not yet connected. No milestone status is inferred from DIT or title status.</p>
                <button type="button" onClick={() => setSection("dit")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Open production ingest and verification</button>
              </div>
            </div>
          ) : null}

          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
        </section>
      ) : null}
    </div>
  );
}

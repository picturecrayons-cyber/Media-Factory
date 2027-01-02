import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { ManageList, SellingHero } from "@/components/bridge/dashboard-selling";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { OwnerLoopRevenue } from "@/components/bridge/owner-loop-revenue";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "productions" | "dit" | null;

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
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access", actor.userId],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
    enabled: true,
  });

  return (
    <div className="bridge-dashboard mx-auto max-w-6xl space-y-5">
      {section ? null : (
        <>
          <header>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Studio workspace</p>
            <h1 className="mt-1 font-display text-2xl font-semibold">Welcome, {actor.organizationName || actor.displayName}</h1>
            <p className="mt-1 text-sm text-muted">Your films, publication channels and earnings — together.</p>
          </header>

          <OwnerLoopRevenue userId={actor.userId} />

          <section aria-label="Your next action" className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Your next action</p>
                <h2 className="mt-1 font-display text-lg font-semibold">Continue with your films</h2>
                <p className="mt-1 text-sm text-muted">Open a title to upload assets, complete details and follow its review status.</p>
              </div>
              <button type="button" onClick={() => setSection("titles")} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg">
                Open Studio Titles →
              </button>
            </div>
          </section>

          <NotificationsPanel actor={actor} compact />

          <section aria-label="Your film overview" className="rounded-2xl border border-line bg-surface p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold">Your film status</h2>
                <p className="text-sm text-muted">A quick view of titles that need attention.</p>
              </div>
              <button type="button" onClick={() => setSection("titles")} className="text-sm font-semibold text-accent">All titles →</button>
            </div>
            <FilmStatusCards actor={actor} />
          </section>

          <section aria-label="Start a new submission" className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-semibold">Start something new</h2>
              <p className="text-sm text-muted">Choose a submission type. Details and applicable prices are shown before you proceed.</p>
            </div>
            <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
          </section>

          <div className="border-t border-line pt-4">
            <button type="button" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
              {showMore ? "Hide workspace links ↑" : "More workspace links ↓"}
            </button>
          </div>
          {showMore ? (
            <ManageList
              label="Studio workspaces"
              items={[
                { title: "Productions", description: "Production activity and media handover.", action: () => setSection("productions") },
                { title: "DIT Agent", description: "Camera-card ingest, copy verification and sign-off.", action: () => setSection("dit") },
                { title: "Studio Storage", description: "Storage options and quote requests.", to: "/media-storage" },
                { title: "Deal Deliveries", description: "Files shared through authorised deals.", to: "/deliveries" },
                { title: "Account & Organisation", description: "Studio profile, organisation and payments.", to: "/account" },
              ]}
            />
          ) : null}
        </>
      )}

      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "productions" ? "Productions" : "DIT Agent"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to dashboard</button>
          </div>
          {section === "titles" ? (
            <>
              <TitleList empty="No finished films are currently returned for this studio account." actor={actor} />
              <MyChannelStatus actor={actor} />
              <MyStoryConcepts actor={actor} />
            </>
          ) : null}
          {section === "productions" ? (
            <div className="space-y-5">
              <div className="rounded-xl border border-line bg-surface p-4">
                <h3 className="font-semibold">Production activity</h3>
                <p className="mt-1 text-sm text-muted">Production-linked work is available through DIT ingest sessions. Each record remains scoped to the authenticated Studio organisation.</p>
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

import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { ManageList, SellingHero } from "@/components/bridge/dashboard-selling";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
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
  const storyAccessQ = useQuery({ queryKey: ["story-concept-access", actor.userId], queryFn: () => getStoryConceptAccess(), retry: 1, enabled: true });
  return (
    <div className="bridge-dashboard mx-auto max-w-6xl">
      <p className="mb-3 text-sm text-muted">Welcome, {actor.organizationName || actor.displayName}</p>
      {section ? null : (<>
      {/* Creator pattern: one real next step, notifications, film
          status — everything else collapsed behind More. */}
      <NotificationsPanel actor={actor} />
      <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
      <a href="/media-storage" className="mb-5 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 transition hover:border-accent sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0">
          <strong className="block font-display text-lg">Need storage for your film?</strong>
          <span className="mt-1 block text-sm text-muted">See storage options and request a price before you pay.</span>
        </span>
        <span className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line-strong px-5 text-sm font-semibold">View storage options →</span>
      </a>
      <FilmStatusCards actor={actor} />
      <div className="mt-6">
        <button type="button" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}
          className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
          {showMore ? "Hide studio tools ↑" : "More studio tools ↓"}
        </button>
      </div>
      {showMore ? (<>
        <ManageList
          label="Manage your studio"
          items={[
            { title: "Studio Titles", description: "Finished films and story concepts.", action: () => setSection("titles") },
            { title: "Productions", description: "Production activity, DIT ingest and verified media handover.", action: () => setSection("productions") },
            { title: "DIT Agent", description: "Register camera-card manifests, verify copies and record DIT sign-off.", action: () => setSection("dit") },
            { title: "Studio Storage", description: "View paid storage options and capacity enquiries.", to: "/media-storage" },
            { title: "Title Documents & Rights", description: "Open agreements and document requests.", action: () => setSection("titles") },
            { title: "Catalogue Listings", description: "Manage eligible buyer and licensing listings.", action: () => setSection("titles") },
            { title: "Deal Deliveries", description: "View authorised delivery activity.", to: "/deliveries" },
            { title: "Account & Organisation", description: "Studio profile, organisation, GST, invoice and payout details.", to: "/account" },
          ]}
        />
      </>) : null}
      </>)}

      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "productions" ? "Productions" : "DIT Agent"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to home</button>
          </div>

          {section === "titles" ? <><TitleList empty="No finished films are currently returned for this studio account." actor={actor} /><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}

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

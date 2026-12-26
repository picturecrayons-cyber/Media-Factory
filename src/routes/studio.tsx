import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { PrimaryNextStep } from "@/components/bridge/ia-clarity";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { OwnerLoopRevenue } from "@/components/bridge/owner-loop-revenue";
import { ManageList, SellingHero } from "@/components/bridge/dashboard-selling";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { ProductionServicesDesk } from "@/components/bridge/production-services-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "productions" | "dit" | "services" | null;

const comingSoonModules = [
  ["Schedule", "Shared production and delivery calendar."],
  ["Insights", "Verified portfolio and performance analytics."],
] as const;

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
  const storyAccessQ = useQuery({ queryKey: ["story-concept-access", actor.userId], queryFn: () => getStoryConceptAccess(), retry: 1 });
  return (
    <div className="bridge-dashboard mx-auto max-w-6xl">
      <p className="mb-3 text-sm text-muted">Welcome, {actor.organizationName || actor.displayName}</p>
      {section ? null : (<>
      <PrimaryNextStep title="Open your film" waitingOn="user"
        detail="Upload files, sign agreements and see what is next — in one place."
        actionLabel="Studio Titles" onAction={() => setSection("titles")} />
      {/* Agreement/action notifications before the film list, so a
          signature waiting on the owner is the first thing seen. */}
      <NotificationsPanel actor={actor} />
      <SellingHero studio story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
      <FilmStatusCards actor={actor} />
      <OwnerLoopRevenue userId={actor.userId} />
      <RevenueCatalogue audience="studio" />
      <ManageList
        label="Manage your studio"
        items={[
          { title: "Studio Titles", description: "Finished films and story concepts.", action: () => setSection("titles") },
          { title: "Productions", description: "Production activity, DIT ingest and verified media handover.", action: () => setSection("productions") },
          { title: "DIT Agent", description: "Register camera-card manifests, verify copies and record DIT sign-off.", action: () => setSection("dit") },
          { title: "Production Services", description: "Manage cameras, lenses, equipment rental requests and provider team access.", action: () => setSection("services") },
          { title: "Deliveries", description: "View authorized delivery activity.", to: "/deliveries" },
          { title: "Account & Organisation", description: "Studio profile, organisation, GST, invoice and payout details.", to: "/account" },
        ]}
      />
      </>)}

      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "productions" ? "Productions" : section === "dit" ? "DIT Agent" : "Production Services"}</h2>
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
              <div>
                <h3 className="font-semibold">Other studio modules</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {comingSoonModules.map(([name, description]) => (
                    <article key={name} className="rounded-xl border border-dashed border-line p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-semibold">{name}</h4>
                        <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span>
                      </div>
                      <p className="mt-2 text-sm text-muted">{description}</p>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
          {section === "services" ? <ProductionServicesDesk actor={actor} /> : null}
        </section>
      ) : null}
    </div>
  );
}

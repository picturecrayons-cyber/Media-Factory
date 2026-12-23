import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { PrimaryNextStep } from "@/components/bridge/ia-clarity";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "productions" | "dit" | null;

const facilities = [
  { title: "Studio Titles", detail: "Films, concepts and agreements", action: "titles" as const },
  { title: "Productions", detail: "Production activity and handover", action: "productions" as const },
  { title: "DIT Agent", detail: "Ingest, copy verification and sign-off", action: "dit" as const },
];

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio workspace">
          <StudioHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<StudioSection>(null);
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access", actor.userId],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
  });

  return (
    <div className="bridge-dashboard mx-auto max-w-6xl space-y-4">
      {section === null ? (
        <>
          <section aria-label="Studio overview" className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Studio workspace</p>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">
              {actor.organizationName || actor.displayName}
            </h1>
            <p className="mt-1 text-sm text-muted">Your films, production tools and Bridge services — in one place.</p>
          </section>

          <section aria-label="Next action" className="space-y-2">
            <PrimaryNextStep
              title="Your next step"
              waitingOn="user"
              detail="Open Studio Titles to review film progress, complete requested files and check agreements."
              actionLabel="Open Studio Titles"
              onAction={() => setSection("titles")}
            />
          </section>

          <section aria-labelledby="studio-films-heading" className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 id="studio-films-heading" className="font-display text-lg font-semibold">My films</h2>
                <p className="text-xs text-muted">Live title status and outstanding items</p>
              </div>
              <button type="button" onClick={() => setSection("titles")} className="text-sm font-semibold text-accent hover:underline">All titles →</button>
            </div>
            <FilmStatusCards actor={actor} />
          </section>

          <section aria-labelledby="studio-tools-heading" className="space-y-3">
            <div>
              <h2 id="studio-tools-heading" className="font-display text-lg font-semibold">Studio facilities</h2>
              <p className="text-xs text-muted">Choose a workspace to continue.</p>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {facilities.map((item) => (
                <button
                  key={item.action}
                  type="button"
                  onClick={() => setSection(item.action)}
                  className="group flex min-h-[76px] items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-left transition hover:border-accent hover:bg-surface/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">{item.title}</span>
                    <span className="mt-0.5 block text-xs text-muted">{item.detail}</span>
                  </span>
                  <span aria-hidden="true" className="text-lg text-muted transition group-hover:translate-x-0.5">→</span>
                </button>
              ))}
              <a href="/deliveries" className="group flex min-h-[76px] items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 transition hover:border-accent hover:bg-surface/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <span className="min-w-0">
                  <span className="block font-semibold">Deliveries</span>
                  <span className="mt-0.5 block text-xs text-muted">Authorized delivery activity</span>
                </span>
                <span aria-hidden="true" className="text-lg text-muted transition group-hover:translate-x-0.5">→</span>
              </a>
              <a href="/account" className="group flex min-h-[76px] items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 transition hover:border-accent hover:bg-surface/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <span className="min-w-0">
                  <span className="block font-semibold">Account & organisation</span>
                  <span className="mt-0.5 block text-xs text-muted">Studio profile, GST and payout details</span>
                </span>
                <span aria-hidden="true" className="text-lg text-muted transition group-hover:translate-x-0.5">→</span>
              </a>
            </div>
          </section>

          <section className="grid gap-2 sm:grid-cols-2">
            <details className="rounded-xl border border-line bg-surface px-4 py-3">
              <summary className="cursor-pointer list-none font-semibold [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between">Bridge services <span className="text-muted">+</span></span>
                <span className="mt-1 block text-xs font-normal text-muted">QC, mastering, artwork, subtitles and more</span>
              </summary>
              <div className="mt-3 border-t border-line pt-3">
                <p className="mb-3 text-sm text-muted">Explore available services and request a scope and quote. Prices are shown before you commit; a quote request does not place an order.</p>
                <RevenueCatalogue audience="studio" />
              </div>
            </details>
            <details className="rounded-xl border border-line bg-surface px-4 py-3">
              <summary className="cursor-pointer list-none font-semibold [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between">Notifications & activity <span className="text-muted">+</span></span>
                <span className="mt-1 block text-xs font-normal text-muted">Agreements, requests and status updates</span>
              </summary>
              <div className="mt-3 border-t border-line pt-3">
                <NotificationsPanel actor={actor} />
              </div>
            </details>
          </section>

          <p className="px-1 text-xs text-muted">More tools will appear here as they become available to your studio.</p>
        </>
      ) : (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Studio workspace</p>
              <h2 className="font-display text-xl font-semibold">
                {section === "titles" ? "Studio Titles" : section === "productions" ? "Productions" : "DIT Agent"}
              </h2>
            </div>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">Back to workspace</button>
          </div>

          {section === "titles" ? (
            <>
              <TitleList empty="No finished films are currently returned for this studio account." actor={actor} />
              <MyChannelStatus actor={actor} />
              <MyStoryConcepts actor={actor} />
            </>
          ) : null}

          {section === "productions" ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-line bg-surface p-4">
                <h3 className="font-semibold">Production activity</h3>
                <p className="mt-1 text-sm text-muted">Existing production-linked work is available through DIT ingest sessions. Each record remains scoped to the authenticated Studio organisation.</p>
                <p className="mt-3 text-xs text-muted">Project milestones, call sheets and production scheduling are not yet connected. No milestone status is inferred from DIT or title status.</p>
                <button type="button" onClick={() => setSection("dit")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Open production ingest and verification</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <article className="rounded-xl border border-dashed border-line p-4">
                  <h4 className="font-semibold">Schedule <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span></h4>
                  <p className="mt-2 text-sm text-muted">Shared production and delivery calendar.</p>
                </article>
                <article className="rounded-xl border border-dashed border-line p-4">
                  <h4 className="font-semibold">Insights <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span></h4>
                  <p className="mt-2 text-sm text-muted">Verified portfolio and performance analytics.</p>
                </article>
              </div>
            </div>
          ) : null}

          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
        </section>
      )}
    </div>
  );
}

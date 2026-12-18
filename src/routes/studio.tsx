import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { BridgeDashboardCard } from "@/components/bridge/dashboard-card";
import { BusinessInsightsPanel } from "@/components/bridge/business-insights-panel";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { StudioSchedule } from "@/components/bridge/studio-schedule";
import { StudioStatements } from "@/components/bridge/studio-statements";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });

type StudioSection = "titles" | "productions" | "dit" | "schedule" | "statements" | null;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Workspace">
          <StudioHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<StudioSection>(null);
  const primaryCards = [
    { title: "Studio Titles", description: "Manage finished films and submitted story concepts belonging to your studio.", onClick: () => setSection("titles") },
    { title: "Production Operations", description: "Review production-linked activity and open the existing DIT ingest workflow.", onClick: () => setSection("productions") },
    { title: "DIT & Camera-to-Cloud", description: "Register camera-card manifests, verify media copies and record DIT sign-off.", onClick: () => setSection("dit") },
  ];
  const intakeCards = [
    { title: "Submit a Finished Film", description: "Register a completed production for title review and rights preparation.", to: "/submit-film" },
    { title: "Submit a Story / Concept", description: "Send a project concept through the Studio-only Crayons Network intake.", to: "/submit-concept" },
    { title: "Deliveries", description: "Review authorized delivery activity and media handover records.", to: "/deliveries" },
    { title: "Studio Business Profile", description: "Manage studio account and organization information.", to: "/account" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-7">
      <section className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Studio business workspace</p>
            <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">One workspace for your productions and media operations.</h2>
            <p className="mt-3 text-sm leading-6 text-muted">Coordinate studio title intake, production-linked activity, DIT verification, story development and authorized deliveries using your studio's existing account permissions.</p>
            {actor.organizationName ? <p className="mt-4 text-sm font-semibold">{actor.organizationName}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/submit-film" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90">Submit a finished film</Link>
            <Link to="/account" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-line px-4 py-2 text-sm font-semibold transition hover:border-accent">Studio profile</Link>
          </div>
        </div>
      </section>

      <BusinessInsightsPanel heading="Studio revenue & performance" description="View verified film receipts, paid studio shares and pending settlements for your studio titles." />

      <section aria-labelledby="studio-operations">
        <div className="mb-3">
          <h2 id="studio-operations" className="font-display text-lg font-semibold">Production & media operations</h2>
          <p className="mt-1 text-sm text-muted">Your core studio workspaces.</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {primaryCards.map((card) => <BridgeDashboardCard key={card.title} {...card} />)}
        </div>
      </section>

      <section aria-labelledby="studio-intake">
        <div className="mb-3">
          <h2 id="studio-intake" className="font-display text-lg font-semibold">Projects & business administration</h2>
          <p className="mt-1 text-sm text-muted">Submit new work and manage authorized business activity.</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {intakeCards.map((card) => <BridgeDashboardCard key={card.title} {...card} />)}
        </div>
      </section>

      {section ? (
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-6" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Studio operations</p>
              <h2 className="mt-1 font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : section === "productions" ? "Production Operations" : section === "schedule" ? "Production Schedule" : section === "statements" ? "Studio Statements" : "DIT & Camera-to-Cloud"}</h2>
            </div>
            <button type="button" onClick={() => setSection(null)} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold transition hover:border-accent">Back to workspace</button>
          </div>

          {section === "titles" ? <><TitleList empty="No finished-film title records are currently available for this studio account." /><MyStoryConcepts /></> : null}

          {section === "productions" ? (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <article className="rounded-xl border border-line bg-bg p-4">
                  <h3 className="font-semibold">Production Schedule</h3>
                  <p className="mt-1 text-sm text-muted">View production dates and schedule events attached to your studio titles.</p>
                  <p className="mt-3 text-xs text-muted">Existing schedule records only. This view does not create or change production dates.</p>
                  <button type="button" onClick={() => setSection("schedule")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold transition hover:border-accent">Open Schedule</button>
                </article>
                <article className="rounded-xl border border-line bg-bg p-4">
                  <h3 className="font-semibold">Studio Statements</h3>
                  <p className="mt-1 text-sm text-muted">Review verified channel statements and settlement evidence for your titles.</p>
                  <p className="mt-3 text-xs text-muted">Read-only records. Unverified amounts and estimates are excluded from receipts.</p>
                  <button type="button" onClick={() => setSection("statements")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold transition hover:border-accent">Open Statements</button>
                </article>
                <article className="rounded-xl border border-line bg-bg p-4 sm:col-span-2">
                  <h3 className="font-semibold">DIT & Camera-to-Cloud</h3>
                  <p className="mt-1 text-sm text-muted">Register camera-card manifests, verify Primary and Recovery copies and record DIT sign-off.</p>
                  <button type="button" onClick={() => setSection("dit")} className="mt-4 rounded-lg border border-line px-3 py-2 text-sm font-semibold transition hover:border-accent">Open DIT workspace</button>
                </article>
              </div>
            </div>
          ) : null}

          {section === "schedule" ? <StudioSchedule /> : null}
          {section === "statements" ? <StudioStatements /> : null}
          {section === "dit" ? <DitAgentDesk actor={actor} /> : null}
        </section>
      ) : null}

      <p className="text-xs leading-5 text-muted">Studio submissions, DIT verification, rights review and Loop publication are separate workflows. Completing one does not automatically approve or publish a title.</p>
    </div>
  );
}

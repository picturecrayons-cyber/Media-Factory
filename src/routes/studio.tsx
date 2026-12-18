import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { ProductLaunchpad } from "@/components/bridge/product-launchpad";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/studio")({ component: Studio });
type StudioSection = "titles" | "productions" | null;
const comingSoonModules = [
  ["Schedule", "Shared production and delivery calendar."],
  ["Statements", "Studio licensing statements and settlement reporting."],
  ["Insights", "Verified portfolio and performance analytics."],
] as const;

function Studio() {
  return <RequireBridge allow="studio">{(actor) => (
    <BridgeShell actor={actor} title="Studio dashboard"><StudioHome actor={actor} /></BridgeShell>
  )}</RequireBridge>;
}

function StudioHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<StudioSection>(null);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <p className="text-sm text-muted">{actor.organizationName || actor.displayName}</p>
      <ProductLaunchpad label="Studio products" items={[
        { title: "New Finished Film", description: "Submit a completed film.", to: "/submit-film" },
        { title: "Story / Concept", description: "Submit and manage story concepts.", to: "/submit-concept" },
        { title: "DIT Agent", description: "Register camera-card manifests, verify copies and record DIT sign-off.", to: "/dit-agent" },
        { title: "Media Cloud Storage", description: "View verified assets scoped to your Studio organization.", to: "/media-storage/workspace" },
      ]} />
      <section className="flex flex-wrap gap-3" aria-label="Studio workspace links">
        <button type="button" onClick={() => setSection("titles")} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Studio Titles</button>
        <button type="button" onClick={() => setSection("productions")} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Productions</button>
        <Link to="/deliveries" className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Deliveries</Link>
        <Link to="/account" className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Account</Link>
      </section>
      {section ? <section className="space-y-4" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">{section === "titles" ? "Studio Titles" : "Productions"}</h2>
          <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
        </div>
        {section === "titles" ? <><TitleList empty="No finished films are currently returned for this studio account." /><MyStoryConcepts /></> : null}
        {section === "productions" ? <div className="space-y-5">
          <div className="rounded-xl border border-line bg-surface p-4">
            <h3 className="font-semibold">Production activity</h3>
            <p className="mt-1 text-sm text-muted">Production-linked work is available through DIT ingest sessions. Each record remains scoped to the authenticated Studio organization.</p>
            <p className="mt-3 text-xs text-muted">Project milestones, call sheets and production scheduling are not yet connected. No milestone status is inferred from DIT or title status.</p>
            <Link to="/dit-agent" className="mt-4 inline-flex rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Open DIT Agent</Link>
          </div>
          <div><h3 className="font-semibold">Other studio modules</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {comingSoonModules.map(([name, description]) => <article key={name} className="rounded-xl border border-dashed border-line p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{name}</h4><span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span></div>
                <p className="mt-2 text-sm text-muted">{description}</p>
              </article>)}
            </div>
          </div>
        </div> : null}
      </section> : null}
    </div>
  );
}

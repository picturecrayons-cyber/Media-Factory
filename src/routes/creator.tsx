import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { ProductLaunchpad } from "@/components/bridge/product-launchpad";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/creator")({ component: Creator });
type CreatorSection = "titles" | "submissions" | null;

function Creator() {
  return <RequireBridge allow="creator">{(actor) => (
    <BridgeShell actor={actor} title="Creator dashboard"><CreatorHome actor={actor} /></BridgeShell>
  )}</RequireBridge>;
}

function CreatorHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<CreatorSection>(null);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <p className="text-sm text-muted">{actor.displayName}</p>
      <ProductLaunchpad label="Creator products" items={[
        { title: "New Finished Film", description: "Submit a completed film.", to: "/submit-film" },
        { title: "Story / Concept", description: "Concept submissions are currently available to authorized Studio accounts.", to: "/submit-concept", disabled: true },
        { title: "DIT Agent", description: "Camera ingest and DIT verification are available to Studio accounts.", to: "/dit-agent", disabled: true },
        { title: "Media Cloud Storage", description: "View verified assets belonging to your authorized titles.", to: "/media-storage/workspace" },
      ]} />
      <section className="flex flex-wrap gap-3" aria-label="Creator workspace links">
        <button type="button" onClick={() => setSection("titles")} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">My Titles</button>
        <button type="button" onClick={() => setSection("submissions")} className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">My Submissions</button>
        <Link to="/deliveries" className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Deliveries</Link>
        <Link to="/account" className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent">Account</Link>
      </section>
      {section ? <section className="space-y-4" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
          <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
        </div>
        <TitleList empty="No title records are currently available for this account." />
        {section === "submissions" ? <MyStoryConcepts /> : null}
      </section> : null}
    </div>
  );
}

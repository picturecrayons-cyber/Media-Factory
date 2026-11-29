import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";

export const Route = createFileRoute("/studio/stories")({ component: StudioStories });

function StudioStories() {
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="Stories & Concepts">
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-display text-xl font-semibold">Story / Concept submissions</h2><p className="mt-1 text-sm text-muted">Concepts are curated separately and are not finished-film catalogue entries.</p></div><Link to="/submit-concept" className="rounded-full bg-fg px-4 py-2 text-sm font-semibold text-bg">Submit Story / Concept</Link></div>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-5"><MyStoryConcepts actor={actor} /></section>
    </div>
  </BridgeShell>}</RequireBridge>;
}

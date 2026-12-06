import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

export const Route = createFileRoute("/story-submissions")({ component: StorySubmissions });

function StorySubmissions() {
  return (
    <RequireBridge allow="workspace">
      {(actor) => {
        if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
          return <BridgeShell actor={actor} title="Story / Concept"><p className="rounded-xl border border-line p-4 text-sm">This page is available to Creator and Studio accounts.</p></BridgeShell>;
        }
        return <BridgeShell actor={actor} title="Story / Concept">
          <main className="mx-auto max-w-4xl space-y-4 pb-16">
            <header className="rounded-2xl border border-line bg-surface p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-accent">Separate submission product</p>
              <h2 className="mt-1 font-display text-2xl font-semibold">Your Story / Concept submissions</h2>
              <p className="mt-2 text-sm text-muted">Submit a story idea and track payment, review decisions and buyer-introduction updates here. These are not finished-film title uploads.</p>
            </header>
            {STORY_CONCEPT_ENABLED ? <Link to={actor.accountType === "studio" ? "/submit-concept" : "/creator"} className="inline-flex rounded-full bg-fg px-5 py-2.5 text-sm font-semibold text-bg">
              {actor.accountType === "studio" ? "Submit a Story / Concept" : "Open Creator Desk to submit"}
            </Link> : <p className="rounded-xl border border-line p-4 text-sm text-muted">Story / Concept submissions are temporarily unavailable.</p>}
            <section className="rounded-2xl border border-line bg-surface p-5">
              <MyStoryConcepts userId={actor.userId} />
            </section>
            <p className="text-xs text-muted">Submission fee: ₹1,499 + 18% GST = ₹1,768.82. Review begins only after captured payment is verified. Buyer introductions are separate decisions and do not create licensing rights.</p>
            <Link to={actor.accountType === "studio" ? "/studio" : "/creator"} className="text-sm font-semibold text-accent hover:underline">← Back to workspace</Link>
          </main>
        </BridgeShell>;
      }}
    </RequireBridge>
  );
}

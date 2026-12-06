import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StoryConceptDesk } from "@/components/bridge/story-concept-desk";

export const Route = createFileRoute("/story-review")({ component: StoryReview });

function StoryReview() {
  return (
    <RequireBridge allow="internal">
      {(actor) => actor.internalRole === "super_admin" || actor.internalRole === "legal_reviewer"
        ? <BridgeShell actor={actor} title="Story / Concept review">
            <main className="mx-auto max-w-5xl pb-16">
              <StoryConceptDesk />
            </main>
          </BridgeShell>
        : <BridgeShell actor={actor} title="Story / Concept review">
            <p className="rounded-xl border border-line p-4 text-sm">Super Admin review access required.</p>
          </BridgeShell>}
    </RequireBridge>
  );
}

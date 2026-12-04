import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { OwnershipLegalReviewQueue } from "@/components/bridge/creator-ownership-legal-submission";

export const Route = createFileRoute("/legal-review")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: LegalReview,
});

function LegalReview() {
  return (
    <RequireBridge allow="internal">
      {(actor) => (
        <BridgeShell actor={actor} title="Independent Legal Review">
          {actor.internalRole === "legal_reviewer" ? (
            <OwnershipLegalReviewQueue canDecide={true} canIntake={false} />
          ) : (
            <section className="rounded-2xl border border-line bg-surface p-5">
              <h2 className="font-display text-xl font-semibold">Legal Reviewer access required</h2>
              <p className="mt-2 text-sm text-muted">Only the independent Legal Reviewer role can make Legal decisions. Super Admin intake is handled separately.</p>
            </section>
          )}
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

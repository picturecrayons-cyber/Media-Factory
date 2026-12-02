import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";

export const Route = createFileRoute("/submit-concept")({ component: SubmitConcept });

function SubmitConcept() {
  return (
    <RequireBridge allow="creator_or_studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Story / Concept submission">
          <main className="mx-auto max-w-3xl space-y-6">
            <header className="space-y-2">
              <Link to={actor.accountType === "studio" ? "/studio" : "/creator"} className="text-sm text-accent hover:underline">
                ← Back to workspace
              </Link>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Paid curation service</p>
              <h1 className="font-display text-3xl font-semibold">Story / Concept</h1>
              <p className="text-sm text-muted">
                Submit a story, screenplay or concept for professional curation. Fee: ₹1,499 + applicable GST.
                Your submission is accepted only after server-verified payment.
              </p>
            </header>
            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-3">
              <p className="font-semibold">Payment workflow not yet enabled</p>
              <p className="text-sm text-muted">
                The verified Razorpay order, webhook and paid-submission record are not connected in this release.
                To prevent unpaid submissions, the form is temporarily locked. Do not transfer money outside the Bridge payment flow.
              </p>
            </section>
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

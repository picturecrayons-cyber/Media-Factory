import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";

export const Route = createFileRoute("/help")({ component: Help });

function Help() {
  return (
    <RequireBridge>
      {(actor) => (
        <BridgeShell actor={actor} title="Help & Support">
          <div className="max-w-4xl space-y-6">
            <section className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge support</p>
              <h2 className="mt-2 font-display text-2xl font-semibold">How can we help?</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">Find guidance for submissions, secure assets, review stages and authorized delivery. For account-specific help, contact the Bridge team from your registered email address.</p>
              <a href="mailto:abijithasokan@crayonspictures.com?subject=Crayons%20Bridge%20Support" className="mt-5 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-[#041018]">Contact support</a>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-[0.12em] text-muted">Frequently asked questions</h3>
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className="cursor-pointer text-sm font-semibold">What happens after I submit a finished film?</summary>
                <p className="mt-3 text-sm leading-6 text-muted">Bridge creates a title workspace so you can continue preparing metadata and assets. Submission does not approve QC, ownership, rights, legal review, licensing or publication.</p>
              </details>
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className="cursor-pointer text-sm font-semibold">Why is my title waiting for QC or Rights review?</summary>
                <p className="mt-3 text-sm leading-6 text-muted">Bridge records review stages separately. Check the title's Status section for the current stage and any available corrections. Only authorized Bridge reviewers can approve QC, Rights or Legal decisions.</p>
              </details>
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className="cursor-pointer text-sm font-semibold">When can a title be delivered or published to Loop?</summary>
                <p className="mt-3 text-sm leading-6 text-muted">Only after the required asset verification, QC, rights and legal approvals, licensing terms and publication authorization have passed. Uploading a file alone does not publish it.</p>
              </details>
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className="cursor-pointer text-sm font-semibold">What does Primary / Recovery DIT verification mean?</summary>
                <p className="mt-3 text-sm leading-6 text-muted">Bridge verifies the primary and recovery copies independently against registered source evidence. DIT sign-off remains unavailable until the required verification checks pass.</p>
              </details>
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className="cursor-pointer text-sm font-semibold">Where can I find my earnings and statements?</summary>
                <p className="mt-3 text-sm leading-6 text-muted">Creator statements and payout status are displayed only when verified licensing, payable-ledger and reconciliation data are connected. A title's asking or licensing value is not the same as creator earnings.</p>
              </details>
            </section>

            <section className="rounded-xl border border-line bg-elevated p-5">
              <h3 className="text-sm font-semibold">Useful links</h3>
              <div className="mt-3 flex flex-wrap gap-4 text-sm">
                <Link to="/captions" className="text-accent underline-offset-4 hover:underline">Subtitle & Caption Tools</Link>
                <Link to="/contact" className="text-accent underline-offset-4 hover:underline">Business Enquiry</Link>
                <Link to="/privacy" className="text-accent underline-offset-4 hover:underline">Privacy</Link>
                <Link to="/terms" className="text-accent underline-offset-4 hover:underline">Terms</Link>
              </div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Desk">
          <div className="mx-auto max-w-6xl space-y-6 pb-12">
            <header className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Studio Desk</p>
              <h2 className="font-display text-3xl font-semibold">Welcome back, {actor.organizationName || actor.displayName}</h2>
              <p className="text-sm text-muted">Your organization workspace is ready. Submit a film or continue studio work.</p>
            </header>

            <section aria-labelledby="studio-actions" className="space-y-3">
              <h3 id="studio-actions" className="font-display text-xl font-semibold">What would you like to do?</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <Link to="/submit-film" className="rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
                  <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finished Film</p>
                  <h4 className="mt-2 text-xl font-semibold">Submit a Finished Film</h4>
                  <p className="mt-2 text-sm text-muted">Submit your completed film, metadata and assets for Bridge review.</p>
                  <p className="mt-4 text-sm font-semibold text-accent">New Finished Film →</p>
                </Link>
                <Link to="/submit-concept" className="rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
                  <p className="text-xs font-semibold uppercase tracking-wider text-accent">Paid service</p>
                  <h4 className="mt-2 text-xl font-semibold">Submit a Story / Concept</h4>
                  <p className="mt-2 text-sm text-muted">Submit a story, screenplay or concept for professional curation.</p>
                  <p className="mt-4 text-sm font-semibold text-accent">₹1,499 + applicable GST · Submit Concept →</p>
                  <p className="mt-2 text-xs text-muted">Submission acceptance requires server-verified payment.</p>
                </Link>
              </div>
            </section>

            <section aria-label="Studio workspace shortcuts" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Shortcut href="#studio-titles" title="My Titles" detail="Organization-owned films" />
              <Shortcut href="#studio-tools" title="Review Status" detail="Title review and delivery progress" />
              <Shortcut href="#studio-tools" title="My Assets" detail="Studio-authorized media and DIT" />
              <Link to="/deliveries" className="rounded-xl border border-line p-4 hover:border-accent"><p className="font-semibold">Deliveries</p><p className="mt-1 text-xs text-muted">Authorized handovers</p></Link>
            </section>

            <section aria-labelledby="studio-business" className="space-y-3">
              <div><h3 id="studio-business" className="font-display text-xl font-semibold">Business & Earnings</h3><p className="text-sm text-muted">Only organization-authorized, verified commercial records are displayed.</p></div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <BusinessStatus title="Buyer Interest" detail="Buyer enquiry feed not connected" />
                <BusinessStatus title="Investor Interest" detail="Investor interest feed not connected" />
                <BusinessStatus title="Licensing" detail="Verified license-deal feed not connected" />
                <BusinessStatus title="Studio Earnings" detail="Verified payable ledger not connected" />
              </div>
              <div className="rounded-xl border border-line p-4"><p className="font-semibold">Payout Setup</p><p className="mt-1 text-sm text-muted">Organization beneficiary onboarding and payout history require verified payable reconciliation and an authorized payout integration.</p><p className="mt-2 text-xs font-semibold text-muted">NOT CONNECTED · No payout action is available</p></div>
            </section>

            <section id="studio-titles" className="space-y-3">
              <h3 className="font-display text-xl font-semibold">Studio Titles</h3>
              <p className="text-sm text-muted">Only records returned for this authenticated Studio organization are shown.</p>
              <TitleList empty="No finished films are currently returned for this Studio organization." />
              <MyStoryConcepts />
            </section>

            <details id="studio-tools" className="rounded-xl border border-line p-4">
              <summary className="cursor-pointer font-semibold">Production, DIT & Team tools</summary>
              <div className="mt-5 space-y-6">
                <section className="space-y-2">
                  <h4 className="font-semibold">Dual-copy DIT handover</h4>
                  <p className="text-sm text-muted">Prepare source-card manifests, upload original camera media to OCI Primary, create and verify the OCI Recovery copy under its separate object prefix, and track object read-back, size and SHA-256 for both copies in the same OCI bucket. Both copies are required for handover. Final verification and sign-off remain with authorized Crayons DIT Operations.</p>
                  <DitAgentDesk actor={actor} />
                </section>
                <section className="space-y-2">
                  <h4 className="font-semibold">Team Access</h4>
                  <p className="text-sm text-muted">Verified Studio membership is shown read-only. Invitations, role changes and owner transfers remain disabled until their server-side authorization workflow is available.</p>
                  <StudioMemberDesk />
                </section>
              </div>
            </details>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Shortcut({ href, title, detail }: { href: string; title: string; detail: string }) {
  return <a href={href} className="rounded-xl border border-line p-4 transition hover:border-accent"><p className="font-semibold">{title}</p><p className="mt-1 text-xs text-muted">{detail}</p></a>;
}
function BusinessStatus({ title, detail }: { title: string; detail: string }) {
  return <article className="rounded-xl border border-line p-4"><p className="font-semibold">{title}</p><p className="mt-2 text-xs text-muted">{detail}</p><p className="mt-3 text-[10px] font-semibold uppercase tracking-wider text-muted">NOT CONNECTED</p></article>;
}

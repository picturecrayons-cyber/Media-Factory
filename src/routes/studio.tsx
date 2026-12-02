import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Desk">
          <div className="mx-auto max-w-6xl space-y-8 pb-12">
            <header id="studio-overview" className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Studio workspace</p>
              <h1 className="font-display text-3xl font-semibold">Welcome, {actor.organizationName || actor.displayName}</h1>
              <p className="max-w-3xl text-sm leading-6 text-muted">Manage your organization’s finished films, production files, team access and verified business activity from one workspace.</p>
            </header>

            <WorkspaceNavigation mode="studio" />

            <section id="studio-add-title" aria-labelledby="studio-start" className="space-y-3">
              <div>
                <h2 id="studio-start" className="font-display text-xl font-semibold">Start or continue</h2>
                <p className="mt-1 text-sm text-muted">Finished Film submissions and Story / Concept submissions follow separate review paths.</p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Link to="/submit-film" className="group rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
                  <p className="text-xs font-semibold uppercase tracking-wider text-accent">Finished Film · Rights intake</p>
                  <h3 className="mt-2 text-xl font-semibold">Submit a title for buyer review</h3>
                  <p className="mt-2 text-sm leading-6 text-muted">Enter title identity, rights scope, authorization and buyer access. The title starts in DRAFT; evidence review, QC and legal approval remain separate gates.</p>
                  <p className="mt-4 text-sm font-semibold text-accent">Start title submission →</p>
                </Link>
                <Link to="/submit-concept" className="group rounded-2xl border border-line bg-surface p-5 transition hover:border-accent">
                  <p className="text-xs font-semibold uppercase tracking-wider text-accent">Paid curation service</p>
                  <h3 className="mt-2 text-xl font-semibold">Submit a Story / Concept</h3>
                  <p className="mt-2 text-sm leading-6 text-muted">Submit a story, screenplay or concept through its separate payment and curation workflow. It does not create a Finished Film title.</p>
                  <p className="mt-4 text-sm font-semibold text-accent">₹1,499 + applicable GST · Submit concept →</p>
                  <p className="mt-2 text-xs text-muted">Curation begins only after payment is verified.</p>
                </Link>
              </div>
            </section>

            <section aria-label="Studio workspace navigation" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Shortcut href="#studio-titles" title="My Studio Titles" detail="Organization-scoped film records" />
              <Shortcut href="#studio-workflow" title="Production & DIT" detail="Verified files and technical handover" />
              <Shortcut href="#studio-team" title="Team Access" detail="Members, invitations and roles" />
              <Link to="/deliveries" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <p className="font-semibold">Vendor & Deliveries</p>
                <p className="mt-1 text-xs text-muted">Authorized delivery requests and handovers</p>
              </Link>
            </section>

            <section id="studio-titles" aria-labelledby="studio-titles-heading" className="scroll-mt-6 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id="studio-titles-heading" className="font-display text-xl font-semibold">Studio Title Workspace</h2>
                  <p className="mt-1 text-sm text-muted">Only titles returned for your authenticated, active Studio organization membership are shown.</p>
                </div>
                <Link to="/submit-film" className="rounded-full border border-line px-4 py-2 text-sm font-semibold transition hover:border-accent">Submit another title</Link>
              </div>
              <TitleList empty="No finished films are currently available to this Studio organization. Submit a title or ask an organization administrator to verify the title-to-Studio association." />
            </section>

            <section id="studio-concepts" aria-labelledby="studio-concepts-heading" className="scroll-mt-6 space-y-3">
              <div>
                <h2 id="studio-concepts-heading" className="font-display text-xl font-semibold">My Story / Concept Submissions</h2>
                <p className="mt-1 text-sm text-muted">Separate curation workflow. These submissions are not Finished Film titles, licensing records or Loop publications.</p>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-5"><MyStoryConcepts /></div>
            </section>

            <section id="studio-workflow" aria-labelledby="studio-workflow-heading" className="scroll-mt-6 space-y-3">
              <div>
                <h2 id="studio-workflow-heading" className="font-display text-xl font-semibold">Production & DIT</h2>
                <p className="mt-1 text-sm text-muted">Upload and track production materials. Upload receipt is not QC approval or delivery sign-off.</p>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-5">
                <h3 className="font-semibold">Dual-copy DIT handover</h3>
                <p className="mt-2 text-sm leading-6 text-muted">Prepare source-card manifests, upload original camera media to OCI Primary, create and verify the separate OCI Recovery copy, and record object read-back, size and SHA-256 for both copies. Final verification and sign-off remain with authorized Crayons DIT Operations.</p>
                <div className="mt-4"><DitAgentDesk actor={actor} /></div>
              </div>
            </section>

            <section id="studio-team" aria-labelledby="studio-team-heading" className="scroll-mt-6 space-y-3">
              <div>
                <h2 id="studio-team-heading" className="font-display text-xl font-semibold">Team & organization access</h2>
                <p className="mt-1 text-sm text-muted">Manage Studio membership independently from platform Admin and Super Admin roles.</p>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-5">
                <StudioMemberDesk />
              </div>
            </section>

            <section aria-labelledby="studio-business-heading" className="space-y-3">
              <div>
                <h2 id="studio-business-heading" className="font-display text-xl font-semibold">Business & earnings</h2>
                <p className="mt-1 text-sm text-muted">Commercial information is shown only when verified, organization-scoped backend records and reconciliation data are available.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <BusinessStatus title="Buyer Interest" detail="Organization-scoped buyer enquiry feed is not connected." />
                <BusinessStatus title="Investor Interest" detail="Organization-scoped investor interest feed is not connected." />
                <BusinessStatus title="Licensing" detail="Verified license agreements and deal-status feed is not connected." />
                <BusinessStatus title="Studio Earnings" detail="Reconciled organization-payable ledger and statement feed is not connected." />
              </div>
              <p className="text-xs leading-5 text-muted">NOT VERIFIED · No verified Studio payable statement feed. Asking prices, buyer interest and captured payments are not presented as Studio earnings. Payout setup remains unavailable until beneficiary authorization and payable reconciliation are verified.</p>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Shortcut({ href, title, detail }: { href: string; title: string; detail: string }) {
  return <a href={href} className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent"><p className="font-semibold">{title}</p><p className="mt-1 text-xs text-muted">{detail}</p></a>;
}

function BusinessStatus({ title, detail }: { title: string; detail: string }) {
  return <article className="rounded-xl border border-line bg-surface p-4"><p className="font-semibold">{title}</p><p className="mt-2 text-xs leading-5 text-muted">{detail}</p><p className="mt-3 text-[10px] font-semibold uppercase tracking-wider text-muted">NOT CONNECTED</p></article>;
}

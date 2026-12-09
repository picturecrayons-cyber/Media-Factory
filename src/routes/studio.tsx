import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { DistributionDiscoveryDesk } from "@/components/bridge/distribution-discovery-desk";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

const comingSoonModules = [
  ["Productions", "Project-level production tracking and milestone management."],
  ["Schedule", "Shared production and delivery calendar."],
  ["Statements", "Studio licensing statements and settlement reporting."],
  ["Insights", "Verified portfolio and performance analytics."],
] as const;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-5xl space-y-8 px-1 pb-16">
            <section id="home" className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
              <h2 className="font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
              <p className="max-w-2xl text-sm text-muted">
                Manage studio-owned submissions, production handover and verified media ingest. Member access and title visibility remain server-authorized.
              </p>
            </section>

            <section id="studio-submission" className="space-y-4" aria-labelledby="studio-submission-heading">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Priority 1 · Primary action</p>
                <h3 id="studio-submission-heading" className="mt-1 font-display text-xl font-semibold">New submission</h3>
                <p className="mt-1 text-sm text-muted">
                  Choose a dedicated workflow. Finished films and Story / Concept submissions remain separate and subject to Bridge QC, Legal and Rights approvals.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Link to="/submit-film" className="group rounded-xl border border-line bg-surface p-5 transition hover:border-accent">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">Finished film workflow</span>
                  <strong className="mt-2 block text-base">New Finished Film</strong>
                  <p className="mt-1 text-sm text-muted">Submit a completed film for rights and buyer review.</p>
                  <span className="mt-4 inline-flex text-sm font-semibold text-accent">Start submission →</span>
                </Link>
                <Link to="/submit-concept" className="group rounded-xl border border-line bg-surface p-5 transition hover:border-accent">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">Separate curation workflow</span>
                  <strong className="mt-2 block text-base">Story / Concept</strong>
                  <p className="mt-1 text-sm text-muted">Submit a story or concept for separate curation.</p>
                  <span className="mt-4 inline-flex text-sm font-semibold text-accent">Submit concept →</span>
                </Link>
              </div>
            </section>

            <section id="studio-production-dit" className="space-y-3" aria-labelledby="studio-production-heading">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Priority 2 · Production operations</p>
                <h3 id="studio-production-heading" className="mt-1 font-display text-xl font-semibold">Production & DIT</h3>
                <p className="mt-1 text-sm text-muted">Production operations and media handover.</p>
              </div>
              <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
                <p className="text-sm text-muted">
                  Open the existing delivery workspace for media handover, or go to DIT Agent for camera-card ingest and two-copy verification. Project tracking and scheduling are not active yet.
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <Link to="/deliveries" className="inline-flex min-h-10 items-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white">
                    View deliveries
                  </Link>
                  <a href="#studio-dit" className="inline-flex min-h-10 items-center rounded-lg border border-line px-4 py-2 text-sm font-semibold">
                    Open DIT Agent
                  </a>
                </div>
              </div>
            </section>

            <section id="studio-dit-entry" className="space-y-3" aria-labelledby="studio-dit-entry-heading">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Priority 3 · Media ingest & storage</p>
                <h3 id="studio-dit-entry-heading" className="mt-1 font-display text-xl font-semibold">DIT Agent & Cloud Storage</h3>
                <p className="mt-1 text-sm text-muted">
                  Camera-card manifest, SHA-256 checksum evidence, OCI Primary upload, independent Recovery Vault verification and operator sign-off.
                </p>
              </div>
              <a href="#studio-dit" className="inline-flex min-h-10 items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold hover:border-accent">
                Open DIT ingest desk →
              </a>
            </section>

            <section id="studio-titles" className="space-y-5">
              <div className="border-t border-line pt-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">Your catalogue</p>
                <h3 className="mt-1 font-display text-xl font-semibold">Finished films</h3>
                <p className="mt-1 text-sm text-muted">Only titles authorized for this studio account should appear here.</p>
              </div>
              <TitleList empty="No finished films are currently returned for this studio account." />
              <div className="border-t border-line pt-5">
                <h3 className="font-display text-lg font-semibold">Story / Concept submissions</h3>
                <p className="mt-1 text-sm text-muted">Track concepts separately from finished-film title records.</p>
                <div className="mt-3">
                  <MyStoryConcepts />
                </div>
              </div>
            </section>

            <DistributionDiscoveryDesk userId={actor.userId} />

            <section id="studio-storage" className="space-y-3 rounded-xl border border-line bg-surface p-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Separate digital product</p>
                <h3 className="mt-1 font-display text-xl font-semibold">Storage Space</h3>
                <p className="mt-1 max-w-3xl text-sm text-muted">
                  Manage production media storage, verified copies and archive capacity. The catalogue currently has no active storage rates, so checkout and capacity changes remain disabled until pricing and quota rules are verified.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-line p-3"><strong className="text-sm">Storage usage</strong><p className="mt-1 text-xs text-muted">Usage meter connection pending.</p></div>
                <div className="rounded-lg border border-line p-3"><strong className="text-sm">Storage plans</strong><p className="mt-1 text-xs text-muted">No active customer-facing rates are configured.</p></div>
                <div className="rounded-lg border border-line p-3"><strong className="text-sm">Add capacity</strong><p className="mt-1 text-xs text-muted">Checkout remains disabled until capacity and pricing are certified.</p></div>
              </div>
            </section>

            <section id="studio-dit" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">DIT Agent & Cloud Storage</h3>
                <p className="mt-1 text-sm text-muted">
                  Register source-card manifests, upload original files to OCI Primary, verify the independent Recovery Vault copy against SHA-256 evidence, and record operator sign-off. Server actions are restricted to active Studio owner, admin, producer or DIT memberships.
                </p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-members" className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-xl font-semibold">Members & Roles</h3>
                  <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Role management — Coming soon</span>
                </div>
                <p className="mt-1 text-sm text-muted">The verified member roster is read-only. Invitations, access changes and owner transfers are not enabled from this workspace.</p>
              </div>
              <StudioMemberDesk />
            </section>

            <section id="studio-coming-soon" className="space-y-3">
              <div>
                <h3 className="font-display text-xl font-semibold">Coming soon</h3>
                <p className="mt-1 text-sm text-muted">These modules are not connected yet. They are shown for visibility only and are not presented as active services.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {comingSoonModules.map(([name, description]) => (
                  <article key={name} className="rounded-sm border border-dashed border-line p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold">{name}</h4>
                      <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span>
                    </div>
                    <p className="mt-2 text-sm text-muted">{description}</p>
                  </article>
                ))}
              </div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

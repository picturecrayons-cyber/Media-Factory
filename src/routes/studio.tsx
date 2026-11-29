import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

const productionModules = [
  ["Production tracker", "Project-level production tracking and milestone management."],
  ["Schedule", "Shared production and delivery calendar."],
  ["Statements", "Studio licensing statements and settlement reporting."],
  ["Insights", "Verified portfolio and performance analytics."],
] as const;

const workspaceLinks = [
  { href: "#studio-titles", label: "Studio titles", detail: "Films and story concepts", number: "01" },
  { href: "#studio-members", label: "Organization", detail: "Verified members and roles", number: "02" },
  { href: "#studio-dit", label: "Production & DIT", detail: "Camera-card ingest and handover", number: "03" },
  { href: "#studio-roadmap", label: "More tools", detail: "Upcoming studio modules", number: "04" },
] as const;

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard">
          <div className="mx-auto max-w-6xl space-y-8 pb-16">
            <section className="relative overflow-hidden rounded-2xl border border-line bg-surface p-5 sm:p-8">
              <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
              <div className="relative flex flex-wrap items-start justify-between gap-6">
                <div className="max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Studio workspace</p>
                  <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{actor.organizationName || actor.displayName}</h2>
                  <p className="mt-3 max-w-xl text-sm leading-6 text-muted">Your workspace for studio-owned films, organization access and production handover. Information shown here is limited by your verified Studio membership.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link to="/submit-film" className="inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white transition hover:opacity-90">Submit a film</Link>
                  <Link to="/account" className="inline-flex min-h-11 items-center rounded-full border border-line-strong bg-bg px-5 text-sm font-semibold transition hover:border-accent">Studio account</Link>
                </div>
              </div>
              <div className="relative mt-7 grid gap-3 border-t border-line pt-5 sm:grid-cols-3">
                <div><p className="text-xs uppercase tracking-wider text-muted">Workspace</p><p className="mt-1 text-sm font-semibold">Studio-owned titles</p></div>
                <div><p className="text-xs uppercase tracking-wider text-muted">Access</p><p className="mt-1 text-sm font-semibold">Verified organization membership</p></div>
                <div><p className="text-xs uppercase tracking-wider text-muted">Workflow</p><p className="mt-1 text-sm font-semibold">Bridge review and DIT handover</p></div>
              </div>
            </section>

            <nav aria-label="Studio workspace sections" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {workspaceLinks.map((item) => (
                <a key={item.href} href={item.href} className="group rounded-xl border border-line bg-surface p-4 transition hover:-translate-y-0.5 hover:border-accent">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold tracking-widest text-accent">{item.number}</span>
                    <span aria-hidden="true" className="text-muted transition group-hover:translate-x-1 group-hover:text-accent">↗</span>
                  </div>
                  <h3 className="mt-4 font-semibold">{item.label}</h3>
                  <p className="mt-1 text-sm text-muted">{item.detail}</p>
                </a>
              ))}
            </nav>

            <section id="studio-titles" className="scroll-mt-28 space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">01 / Catalogue</p>
                  <h3 className="mt-1 font-display text-2xl font-semibold">Studio titles</h3>
                  <p className="mt-1 max-w-2xl text-sm text-muted">Finished films and story concepts returned for this Studio account. Title access is enforced by the server.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link to="/submit-film" className="rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-accent">New finished film</Link>
                  <Link to="/submit-concept" className="rounded-full border border-line-strong px-4 py-2 text-sm font-semibold hover:border-accent">New story concept</Link>
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">Finished films</h4>
                  <span className="text-xs text-muted">Studio-authorized titles only</span>
                </div>
                <TitleList actor={actor} empty="No finished films are currently returned for this Studio account." />
              </div>
              <MyStoryConcepts actor={actor} />
              <p className="text-xs leading-5 text-muted">Submitting a title does not publish it or grant distribution rights. Bridge QC, legal and rights review remain separate approval steps.</p>
            </section>

            <section id="studio-members" className="scroll-mt-28 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">02 / Organization</p>
                <h3 className="mt-1 font-display text-2xl font-semibold">Members & roles</h3>
                <p className="mt-1 max-w-2xl text-sm text-muted">Review the verified membership roster associated with this Studio organization.</p>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">Organization roster</h4>
                  <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">Read only</span>
                </div>
                <StudioMemberDesk />
              </div>
              <p className="text-xs text-muted">Invitations, role changes, suspensions and owner transfers are not enabled in this dashboard.</p>
            </section>

            <section id="studio-dit" className="scroll-mt-28 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">03 / Production operations</p>
                <h3 className="mt-1 font-display text-2xl font-semibold">Production & DIT</h3>
                <p className="mt-1 max-w-2xl text-sm text-muted">Register source-card manifests, verify Primary and Recovery copy evidence, and record operator sign-off.</p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-roadmap" className="scroll-mt-28 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">04 / Workspace roadmap</p>
                <h3 className="mt-1 font-display text-2xl font-semibold">More studio tools</h3>
                <p className="mt-1 max-w-2xl text-sm text-muted">These modules are not connected yet. They are clearly marked as upcoming and do not display simulated activity or analytics.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {productionModules.map(([name, description]) => (
                  <article key={name} className="rounded-xl border border-dashed border-line bg-surface p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-semibold">{name}</h4>
                      <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Coming soon</span>
                    </div>
                    <p className="mt-2 text-sm leading-5 text-muted">{description}</p>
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

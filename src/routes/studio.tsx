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
        <BridgeShell actor={actor} title="Studio workspace">
          <div className="mx-auto max-w-6xl space-y-8 pb-12">
            <section className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
                <h2 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Your authorized films, story submissions, production media and delivery requests — in one workspace.
                  Records and files are limited to your Studio's verified access.
                </p>
              </div>
              <Link to="/deliveries" className="inline-flex min-h-10 items-center rounded-full border border-line px-4 py-2 text-sm font-semibold hover:border-accent">
                Open Deliveries
              </Link>
            </section>

            <section aria-label="Studio actions" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Link to="/submit-film" className="group rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">01 · Finished Film</span>
                <h3 className="mt-2 font-semibold">Submit a film</h3>
                <p className="mt-1 text-sm text-muted">Create a title workspace and submit its metadata and rights package.</p>
                <span className="mt-4 inline-block text-sm font-semibold text-accent">Start submission →</span>
              </Link>
              <Link to="/submit-concept" className="group rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">02 · Original Productions</span>
                <h3 className="mt-2 font-semibold">Submit Story / Concept</h3>
                <p className="mt-1 text-sm text-muted">Free pitching-network submission for Super Admin curation.</p>
                <span className="mt-4 inline-block text-sm font-semibold text-accent">Submit concept →</span>
              </Link>
              <a href="#studio-dit" className="group rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">03 · Production Media</span>
                <h3 className="mt-2 font-semibold">DIT & media ingest</h3>
                <p className="mt-1 text-sm text-muted">Register camera cards and review available ingest evidence.</p>
                <span className="mt-4 inline-block text-sm font-semibold text-accent">Open DIT desk ↓</span>
              </a>
              <Link to="/deliveries" className="group rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">04 · Vendor workflow</span>
                <h3 className="mt-2 font-semibold">Service requests & deliveries</h3>
                <p className="mt-1 text-sm text-muted">Track authorized vendor jobs, receipts and delivery status.</p>
                <span className="mt-4 inline-block text-sm font-semibold text-accent">View requests →</span>
              </Link>
            </section>

            <section id="studio-titles" className="scroll-mt-24 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="font-display text-xl font-semibold">My Studio titles</h3>
                  <p className="mt-1 text-sm text-muted">Only records returned for your authorized Studio membership are shown. Test fixtures are excluded by the title service.</p>
                </div>
                <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open title workspace →</Link>
              </div>
              <TitleList empty="No finished-film records are currently available to this Studio." />
            </section>

            <section id="studio-concepts" className="scroll-mt-24 space-y-3 border-t border-line pt-6">
              <div>
                <h3 className="font-display text-xl font-semibold">My Story / Concept submissions</h3>
                <p className="mt-1 text-sm text-muted">Free network submissions remain separate from finished-film rights review and Crayons Loop publishing.</p>
              </div>
              <MyStoryConcepts />
            </section>

            <section id="studio-dit" className="scroll-mt-24 space-y-3 border-t border-line pt-6">
              <div>
                <h3 className="font-display text-xl font-semibold">DIT & production media</h3>
                <p className="mt-1 max-w-3xl text-sm text-muted">
                  Register source-card manifests and inspect the Primary / Recovery evidence available to your Studio.
                  DIT verification is a technical media check; it does not approve QC, legal rights or licensing.
                </p>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-members" className="scroll-mt-24 space-y-3 border-t border-line pt-6">
              <div>
                <h3 className="font-display text-xl font-semibold">Studio members & access</h3>
                <p className="mt-1 text-sm text-muted">Membership and title access are enforced by the Bridge server. This view does not grant access or transfer ownership.</p>
              </div>
              <StudioMemberDesk />
            </section>

            <section className="grid gap-4 border-t border-line pt-6 md:grid-cols-2">
              <div className="rounded-xl border border-line bg-surface p-5">
                <h3 className="font-semibold">Bridge products & services</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Finished-film licensing and optional production services use separate commercial records. A service checkout must remain closed until its scope, quotation, price and applicable tax are certified.
                </p>
                <Link to="/deliveries" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline">View service requests & delivery jobs →</Link>
                <p className="mt-2 text-xs text-muted">No unverified price or payment button is displayed here.</p>
              </div>
              <div className="rounded-xl border border-line bg-surface p-5">
                <h3 className="font-semibold">Crayons Loop consumer payments</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Viewer subscriptions and film rentals are purchased in Crayons Loop. Bridge remains the authority for title rights and publication; a successful payment alone cannot bypass those controls.
                </p>
                <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline">Open Crayons Loop ↗</a>
              </div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard" workspace="studio">
          <div className="mx-auto max-w-6xl space-y-5 pb-12">
            <header className="overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="border-b border-line bg-elevated px-5 py-4 sm:px-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Studio Desk</p>
                <h1 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">{actor.organizationName || actor.displayName}</h1>
                <p className="mt-1 text-sm text-muted">Studio workspace · Titles, submissions, members and DIT operations</p>
              </div>
              <div className="px-5 py-4 sm:px-6">
                <p className="max-w-2xl text-sm text-muted">A role-scoped workspace for your studio. Each operational area has its own page; title access and member permissions are checked by Bridge.</p>
              </div>
            </header>
            <WorkspaceNavigation mode="studio" active="overview" />
            <section aria-labelledby="studio-overview-heading" className="space-y-3">
              <div>
                <h2 id="studio-overview-heading" className="font-display text-xl font-semibold">Overview</h2>
                <p className="text-sm text-muted">Choose a workspace area to continue. Detailed records are not duplicated on this overview.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <StudioArea to="/studio/titles" title="Studio Titles" description="Open the canonical title library for this studio." />
                <StudioArea to="/studio/submissions" title="Submissions" description="Start a finished-film or Story / Concept submission." />
                <StudioArea to="/studio/members" title="Members & Roles" description="Review the studio member roster and access status." />
                <StudioArea to="/studio/dit" title="Studio DIT" description="Manage source-card manifests and DIT evidence." />
                <StudioArea to="/studio/deliveries" title="Deliveries" description="Open delivery jobs and authorized handover records." />
                <StudioArea to="/account" title="Account & Access" description="Manage your account profile and security." />
              </div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioArea({ to, title, description }: { to: string; title: string; description: string }) {
  return (
    <Link to={to} className="rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted">{description}</p>
    </Link>
  );
}

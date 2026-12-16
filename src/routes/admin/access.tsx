import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StudioInvitationAdminDesk } from "@/components/bridge/studio-invitation-admin-desk";

export const Route = createFileRoute("/admin/access")({ component: AdminAccess });

function AdminAccess() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="People, Roles & Access">
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Private control plane</p>
          <h2 className="mt-1 font-display text-3xl font-semibold">People, Roles & Access</h2>
          <p className="mt-2 max-w-3xl text-sm text-muted">Studio memberships are organization-scoped. Internal roles are separate, private grants. No Studio member receives Global Super Admin or Legal authority through an invitation.</p>
        </header>
        <StudioInvitationAdminDesk />
        <section className="rounded-2xl border border-line p-5">
          <h3 className="font-display text-lg font-semibold">Internal team access</h3>
          <p className="mt-1 text-sm text-muted">Internal reviewer and operations invitations remain on the private Operations desk and use the separate internal-role workflow.</p>
          <a href="/internal#internal-team-access" className="mt-3 inline-flex text-sm font-semibold text-accent underline">Open internal team access →</a>
        </section>
      </div>
    </BridgeShell>
  )}</RequireBridge>;
}

import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import {
  createStudioMemberInvitation,
  listStudioMemberInviteOptions,
  revokeStudioMemberInvitation,
} from "@/lib/bridge/studio-members";

export const Route = createFileRoute("/studio-invitations")({ component: StudioInvitations });

function StudioInvitations() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Membership Invitations">
          <StudioInvitationsBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioInvitationsBody() {
  const qc = useQueryClient();
  const optionsQ = useQuery({
    queryKey: ["studio-member-invitation-options"],
    queryFn: () => listStudioMemberInviteOptions(),
  });
  const [organizationId, setOrganizationId] = useState("");
  const [inviteeUserId, setInviteeUserId] = useState("");
  const createMut = useMutation({
    mutationFn: () => createStudioMemberInvitation({ data: { organizationId, inviteeUserId } }),
    onSuccess: () => {
      toast.success("Studio Member invitation sent");
      setInviteeUserId("");
      void qc.invalidateQueries({ queryKey: ["studio-member-invitation-options"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Invitation failed"),
  });
  const revokeMut = useMutation({
    mutationFn: (invitationId: string) => revokeStudioMemberInvitation({ data: { invitationId } }),
    onSuccess: () => {
      toast.success("Invitation revoked");
      void qc.invalidateQueries({ queryKey: ["studio-member-invitation-options"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Revocation failed"),
  });
  const organizations = optionsQ.data?.organizations ?? [];
  const profiles = optionsQ.data?.eligibleProfiles ?? [];
  const invitations = optionsQ.data?.invitations ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Invite an existing account</h2>
          <p className="mt-1 text-sm text-muted">
            Select a verified existing Bridge account and an active Studio organization. The invitation grants Member only after the recipient signs in and accepts. It never grants Owner or internal privileges.
          </p>
        </div>
        {optionsQ.isError ? <p role="alert" className="text-sm text-accent">Invitation options could not be loaded.</p> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium">
            Existing Studio organization
            <select value={organizationId} onChange={(event) => setOrganizationId(event.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line bg-elevated px-3">
              <option value="">Select organization</option>
              {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.legal_name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">
            Verified existing account
            <select value={inviteeUserId} onChange={(event) => setInviteeUserId(event.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line bg-elevated px-3">
              <option value="">Select account</option>
              {profiles.map((profile) => <option key={profile.user_id} value={profile.user_id}>{profile.display_name || profile.email} · {profile.email} · {profile.account_type}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full border border-line px-3 py-1.5 text-xs text-muted">Role fixed: Member</span>
          <Button type="button" disabled={!organizationId || !inviteeUserId || createMut.isPending} onClick={() => createMut.mutate()}>
            {createMut.isPending ? "Sending invitation…" : "Send Studio Member invitation"}
          </Button>
        </div>
        {!organizations.length && !optionsQ.isPending ? <p className="text-sm text-muted">No active Studio organizations are available.</p> : null}
        {!profiles.length && !optionsQ.isPending ? <p className="text-sm text-muted">No eligible verified accounts are available.</p> : null}
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5 space-y-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Pending invitations</h2>
          <p className="text-sm text-muted">Only unexpired invitations can be revoked.</p>
        </div>
        {invitations.map((invite) => (
          <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
            <div>
              <p className="text-sm font-medium">{invite.invitee_email}</p>
              <p className="text-xs text-muted">{invite.organization_name} · Member · Expires {new Date(invite.expires_at).toLocaleString()}</p>
            </div>
            <Button type="button" variant="outline" disabled={revokeMut.isPending} onClick={() => revokeMut.mutate(invite.id)}>Revoke</Button>
          </div>
        ))}
        {!invitations.length && !optionsQ.isPending ? <p className="text-sm text-muted">No pending invitations.</p> : null}
      </section>
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { BridgeActor } from "@/lib/bridge/session";
import { listStudioMembers } from "@/lib/bridge/studio-members";
import {
  createStudioMemberInvitation,
  listStudioMemberInvitations,
  revokeStudioMemberInvitation,
} from "@/lib/bridge/studio-invitations";

const inviteRoles = ["member", "producer", "dit", "admin"] as const;

export function StudioInvitationDesk({ actor }: { actor: BridgeActor }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof inviteRoles)[number]>("member");
  const [error, setError] = useState("");
  const membersQuery = useQuery({
    queryKey: ["bridge-studio-members", actor.organizationId],
    queryFn: () => listStudioMembers(),
    enabled: Boolean(actor.organizationId),
    retry: false,
  });
  const currentMember = membersQuery.data?.members.find((member) => member.userId === actor.userId);
  const canManage = currentMember?.membershipRole === "owner" || (currentMember?.membershipRole === "admin" && Boolean(currentMember.adminPermissions.includes("studio.invitations.manage_operational")));
  const isOwner = currentMember?.membershipRole === "owner";
  const query = useQuery({
    queryKey: ["bridge-studio-invitations", actor.organizationId],
    queryFn: () => listStudioMemberInvitations(),
    enabled: canManage,
    retry: 1,
  });
  const refresh = async () => {
    setError("");
    await queryClient.invalidateQueries({ queryKey: ["bridge-studio-invitations", actor.organizationId] });
    await queryClient.invalidateQueries({ queryKey: ["bridge-studio-members", actor.organizationId] });
  };
  const createMutation = useMutation({
    mutationFn: () => createStudioMemberInvitation({ data: { email: email.trim(), role } }),
    onSuccess: async () => { setEmail(""); setRole("member"); await refresh(); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Invitation could not be sent"),
  });
  const revokeMutation = useMutation({
    mutationFn: (invitationId: string) => revokeStudioMemberInvitation({ data: { invitationId } }),
    onSuccess: refresh,
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Invitation could not be revoked"),
  });

  if (membersQuery.isPending || !canManage) return null;
  return (
    <section className="space-y-4 rounded-xl border border-line p-4">
      <div>
        <h4 className="text-base font-semibold">Invite a Studio team member</h4>
        <p className="mt-1 text-sm text-muted">
          Each person uses their own verified Studio account and password. Independent Creator accounts remain separate and cannot be converted by an invitation. Enter the email already registered to the Studio account.
          The person must sign in and accept before membership becomes active. Invitations expire after seven days.
        </p>
      </div>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-end">
        <label className="block text-sm font-medium">
          Existing account email
          <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)}
            className="mt-1.5 h-10 w-full rounded-md border border-line bg-white px-3 text-sm"
            placeholder="person@example.com" />
        </label>
        <label className="block text-sm font-medium">
          Studio role
          <select value={role} onChange={(event) => setRole(event.target.value as (typeof inviteRoles)[number])}
            className="mt-1.5 h-10 w-full rounded-md border border-line bg-white px-3 text-sm">
            {inviteRoles.filter((item) => isOwner || item !== "admin").map((item) =>
              <option key={item} value={item}>{item === "dit" ? "DIT" : item[0].toUpperCase() + item.slice(1)}</option>)}
          </select>
        </label>
        <button type="button" disabled={!email.includes("@") || createMutation.isPending}
          onClick={() => createMutation.mutate()}
          className="h-10 rounded-md bg-[#007291] px-4 text-sm font-semibold text-white disabled:opacity-40">
          {createMutation.isPending ? "Sending…" : "Send invitation"}
        </button>
      </div>
      <p className="text-xs text-muted">Admin invitations can only be sent by the Studio Owner. Admins can invite Members, Producers and DIT operators.</p>
      <div className="border-t border-line pt-3">
        <h5 className="text-sm font-semibold">Pending invitations</h5>
        {query.isPending ? <p className="mt-2 text-sm text-muted">Loading invitations…</p> : null}
        {query.isError ? <p role="alert" className="mt-2 text-sm text-muted">Invitations could not be loaded. No records have been assumed.</p> : null}
        {query.data?.invitations.map((invite) => (
          <div key={invite.id} className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3">
            <div>
              <p className="text-sm font-medium">{invite.invitee_email}</p>
              <p className="text-xs text-muted">{invite.invited_role.toUpperCase()} · Expires {new Date(invite.expires_at).toLocaleString()}</p>
            </div>
            <button type="button" disabled={revokeMutation.isPending}
              onClick={() => revokeMutation.mutate(invite.id)}
              className="rounded-md border border-line px-3 py-2 text-xs font-semibold">Revoke invitation</button>
          </div>
        ))}
        {!query.isPending && !query.isError && !query.data?.invitations.length
          ? <p className="mt-2 text-sm text-muted">No pending invitations for this Studio.</p> : null}
      </div>
    </section>
  );
}

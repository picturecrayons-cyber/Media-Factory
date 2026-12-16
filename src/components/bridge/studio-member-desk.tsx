import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { acceptStudioMemberInvite, createStudioMemberInvite, listStudioMembers, revokeStudioMemberInvite } from "@/lib/bridge/studio-members";
import { getBridgeSession } from "@/lib/bridge/session";

export function StudioMemberDesk() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "producer" | "finance" | "project_member" | "read_only" | "dit" | "member">("project_member");
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);
  const [pendingStudioToken, setPendingStudioToken] = useState<string | null>(null);
  const session = useQuery({ queryKey: ["bridge-session"], queryFn: () => getBridgeSession(), retry: 1 });
  const actor = session.data?.profile;
  useEffect(() => { try { setPendingStudioToken(localStorage.getItem("bridge-studio-invite")); } catch { setPendingStudioToken(null); } }, []);
  const canInvite = actor?.accountType === "studio" && !actor.internalRole && (actor.membershipRole === "owner" || actor.membershipRole === "admin");
  const acceptMutation = useMutation({
    mutationFn: () => acceptStudioMemberInvite({ data: { token: pendingStudioToken! } }),
    onSuccess: async () => {
      try { localStorage.removeItem("bridge-studio-invite"); } catch { /* ignore */ }
      setPendingStudioToken(null);
      await queryClient.invalidateQueries({ queryKey: ["bridge-session"] });
      await queryClient.invalidateQueries({ queryKey: ["bridge-studio-members"] });
    },
    onError: (error) => setInviteMessage(error instanceof Error ? error.message : "Invitation could not be accepted."),
  });
  const inviteMutation = useMutation({
    mutationFn: () => createStudioMemberInvite({ data: { email, role } }),
    onSuccess: async () => {
      setEmail("");
      setInviteMessage("Invitation email sent. The member must sign in with the invited email and accept the link.");
      await queryClient.invalidateQueries({ queryKey: ["bridge-studio-members"] });
    },
    onError: (error) => setInviteMessage(error instanceof Error ? error.message : "Invitation could not be sent."),
  });
  const revokeMutation = useMutation({
    mutationFn: (inviteId: string) => revokeStudioMemberInvite({ data: { inviteId } }),
    onSuccess: async () => {
      setInviteMessage("Invitation revoked. Its token can no longer be accepted.");
      await queryClient.invalidateQueries({ queryKey: ["bridge-studio-members"] });
    },
    onError: (error) => setInviteMessage(error instanceof Error ? error.message : "Invitation could not be revoked."),
  });
  function submitInvite(event: FormEvent) {
    event.preventDefault();
    setInviteMessage(null);
    inviteMutation.mutate();
  }
  const query = useQuery({
    queryKey: ["bridge-studio-members"],
    queryFn: () => listStudioMembers(),
    retry: 1,
    enabled: Boolean(actor?.organizationId),
  });

  if (session.isPending) return <p className="text-sm text-muted">Loading Studio membership…</p>;
  if (session.isError) return <p role="alert" className="text-sm text-muted">Studio session could not be verified. Refresh and try again.</p>;
  if (actor?.accountType === "studio" && !actor.organizationId && pendingStudioToken) {
    return <div className="space-y-3 rounded-xl border border-line bg-elevated p-4">
      <p className="text-sm font-medium">You have a Studio invitation waiting.</p>
      <p className="text-xs text-muted">Accept it to join the inviting organization with the assigned Studio role.</p>
      <button type="button" disabled={acceptMutation.isPending} onClick={() => acceptMutation.mutate()} className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50">{acceptMutation.isPending ? "Accepting…" : "Accept Studio invitation"}</button>
      {inviteMessage ? <p role="alert" className="text-xs text-muted">{inviteMessage}</p> : null}
    </div>;
  }
  if (actor?.accountType === "studio" && !actor.organizationId) return <p className="text-sm text-muted">No active Studio organization is linked to this account. A valid invitation link is required to join one.</p>;
  if (query.isPending) return <p className="text-sm text-muted">Loading verified Studio members…</p>;
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-muted">
        Studio membership is unavailable or this account lacks owner/admin permission. No member list was assumed.
      </p>
    );
  }

  const members = query.data.members;

  return (
    <div className="space-y-4">
      {canInvite ? (
        <form onSubmit={submitInvite} className="grid gap-3 rounded-xl border border-line bg-elevated p-4 sm:grid-cols-[1fr_180px_auto] sm:items-end">
          <label className="block text-xs font-medium text-muted">Invite by email
            <input type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="colleague@company.com" className="mt-1 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-fg" />
          </label>
          <label className="block text-xs font-medium text-muted">Studio role
            <select value={role} onChange={(event) => setRole(event.target.value as typeof role)} className="mt-1 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-fg">
              {actor?.membershipRole === "owner" ? <option value="admin">Admin</option> : null}
              <option value="producer">Producer</option>
              <option value="finance">Finance</option>
              <option value="project_member">Project Member</option>
              <option value="read_only">Read-only</option>
              <option value="dit">DIT</option>
              <option value="member">Legacy Member</option>
            </select>
          </label>
          <button type="submit" disabled={inviteMutation.isPending} className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50">{inviteMutation.isPending ? "Sending…" : "Send invite"}</button>
          {inviteMessage ? <p role="status" className="text-xs text-muted sm:col-span-3">{inviteMessage}</p> : null}
        </form>
      ) : null}
      {canInvite ? (
        <section className="space-y-2 rounded-xl border border-line bg-elevated p-4">
          <h3 className="text-sm font-semibold">Pending invitations</h3>
          {query.data.invites.length === 0 ? (
            <p className="text-xs text-muted">No pending invitations.</p>
          ) : (
            <ul className="divide-y divide-line/70">
              {query.data.invites.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{invite.email}</p>
                    <p className="text-xs text-muted">{invite.membershipRole} · Expires {new Date(invite.expiresAt).toLocaleString()}</p>
                  </div>
                  <button
                    type="button"
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(invite.id)}
                    className="h-9 rounded-lg border border-line px-3 text-xs font-semibold text-fg disabled:opacity-50"
                  >
                    {revokeMutation.isPending ? "Revoking…" : "Revoke"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="px-2 py-2">Member</th>
              <th className="px-2 py-2">Email</th>
              <th className="px-2 py-2">Account</th>
              <th className="px-2 py-2">Studio role</th>
              <th className="px-2 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {members.length === 0 ? (
              <tr><td colSpan={5} className="px-2 py-4 text-sm text-muted">No active or suspended members yet. Send the first invitation above.</td></tr>
            ) : members.map((member) => (
              <tr key={member.userId} className="border-b border-line/70">
                <td className="px-2 py-3 font-medium">{member.displayName || member.userId}</td>
                <td className="px-2 py-3">{member.email}</td>
                <td className="px-2 py-3">{member.accountType}</td>
                <td className="px-2 py-3">{member.membershipRole}</td>
                <td className="px-2 py-3">{member.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Organization-scoped roster. Invitation revocation is available to Owners/Admins; membership role changes, suspensions and removals remain disabled pending separate authorization and verification.</p>
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listStudioMembers, updateStudioMemberAccess } from "@/lib/bridge/studio-members";

export function StudioMemberDesk({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const queryClient = useQueryClient();
  const queryKey = ["bridge-studio-members", actor.userId, actor.organizationId];
  const query = useQuery({
    queryKey,
    queryFn: () => listStudioMembers(),
    retry: 1,
  });
  const update = useMutation({
    mutationFn: (args: { userId: string; membershipRole: "producer" | "dit"; status: "active" | "suspended" }) =>
      updateStudioMemberAccess({ data: args }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (query.isPending) return <p role="status" className="text-sm text-muted">Checking your Studio member access…</p>;
  if (query.isError) {
    return (
      <div role="alert" className="space-y-2 rounded-xl border border-line p-4 text-sm text-muted">
        <p className="font-medium">Studio members could not be loaded.</p>
        <p>Check that this account has Studio owner or admin permission, then retry.</p>
        <button type="button" className="font-semibold text-accent underline" onClick={() => void query.refetch()}>Retry member access</button>
      </div>
    );
  }

  const members = query.data.members;
  if (!members.length) {
    return <p className="text-sm text-muted">No active or suspended members are recorded for this Studio organization.</p>;
  }

  return (
    <div className="space-y-3">
      {update.isError ? <p role="alert" className="text-sm text-red-600">{update.error.message}</p> : null}
      {update.isSuccess ? <p role="status" className="text-sm text-muted">Member access updated.</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[840px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="px-2 py-2">Member</th>
              <th className="px-2 py-2">Email</th>
              <th className="px-2 py-2">Account</th>
              <th className="px-2 py-2">Studio role</th>
              <th className="px-2 py-2">Status</th>
              <th className="px-2 py-2">Access controls</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const privileged = ["owner", "admin"].includes(member.membershipRole) || !["producer", "dit"].includes(member.membershipRole);
              return (
                <tr key={member.userId} className="border-b border-line/70">
                  <td className="px-2 py-3 font-medium">{member.displayName || member.userId}</td>
                  <td className="px-2 py-3">{member.email}</td>
                  <td className="px-2 py-3">{member.accountType}</td>
                  <td className="px-2 py-3">{member.membershipRole}</td>
                  <td className="px-2 py-3">{member.status}</td>
                  <td className="px-2 py-3">
                    {privileged || member.userId === actor.userId ? (
                      <span className="text-xs text-muted">Protected role</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={"Role for " + member.displayName}
                          className="rounded-lg border border-line bg-elevated px-2 py-1.5 text-xs"
                          value={member.membershipRole === "dit" ? "dit" : "producer"}
                          disabled={update.isPending}
                          onChange={(event) => update.mutate({
                            userId: member.userId,
                            membershipRole: event.target.value as "producer" | "dit",
                            status: member.status as "active" | "suspended",
                          })}
                        >
                          <option value="producer">Producer</option>
                          <option value="dit">DIT</option>
                        </select>
                        <button
                          type="button"
                          className="rounded-lg border border-line px-2 py-1.5 text-xs font-semibold"
                          disabled={update.isPending}
                          onClick={() => update.mutate({
                            userId: member.userId,
                            membershipRole: member.membershipRole === "dit" ? "dit" : "producer",
                            status: member.status === "active" ? "suspended" : "active",
                          })}
                        >
                          {member.status === "active" ? "Suspend" : "Reactivate"}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Owner/admin authority is protected. Existing members can be assigned Producer or DIT and activated/suspended. Invitations and owner transfers are not enabled.</p>
    </div>
  );
}

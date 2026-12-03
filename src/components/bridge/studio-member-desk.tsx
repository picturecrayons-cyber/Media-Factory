import { useQuery } from "@tanstack/react-query";
import { listStudioMembers } from "@/lib/bridge/studio-members";

export function StudioMemberDesk({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const query = useQuery({
    queryKey: ["bridge-studio-members", actor.userId, actor.organizationId],
    queryFn: () => listStudioMembers(),
    retry: 1,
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
            {members.map((member) => (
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
      <p className="text-xs text-muted">Read-only organization roster. Invitations, role changes, suspensions and removals are not enabled.</p>
    </div>
  );
}

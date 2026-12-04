import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { listStudioMembers } from "@/lib/bridge/studio-members";

type StudioMemberActor = { userId: string; organizationId?: string | null };

async function withTimeout<T>(operation: Promise<T>, timeoutMs = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Request timed out. Retry to check again.")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function StudioMemberDesk({ actor }: { actor: StudioMemberActor }) {
  const query = useQuery({
    queryKey: ["bridge-studio-members", actor.userId, actor.organizationId],
    queryFn: () => withTimeout(listStudioMembers()),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  if (query.isPending) return <p className="text-sm text-muted">Loading verified Studio members…</p>;
  if (query.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <p>Team information is temporarily unavailable. Check your Studio access and try again.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>Retry</Button>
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

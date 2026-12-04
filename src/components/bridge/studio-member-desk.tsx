import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listStudioMembers, updateStudioMember } from "@/lib/bridge/studio-members";

type StudioActor = { userId: string; organizationId?: string | null };
const roleOptions = ["admin", "producer", "dit", "member"] as const;

export function StudioMemberDesk({ actor }: { actor: StudioActor }) {
  const client = useQueryClient();
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["bridge-studio-members", actor.userId, actor.organizationId],
    queryFn: () => listStudioMembers(),
    retry: 1,
  });
  const update = useMutation({
    mutationFn: (input: { userId: string; membershipRole?: typeof roleOptions[number]; status?: "active" | "suspended" | "removed" }) =>
      updateStudioMember({ data: input }),
    onSuccess: async () => {
      setRemoveTarget(null);
      toast.success("Studio membership updated.");
      await client.invalidateQueries({ queryKey: ["bridge-studio-members", actor.userId, actor.organizationId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Studio membership update failed."),
  });

  if (query.isPending) return <p className="text-sm text-muted">Loading verified Studio members…</p>;
  if (query.isError) {
    return (
      <div role="alert" className="text-sm text-muted">
        <p>Studio membership is unavailable or this account lacks owner/admin permission. No member list was assumed.</p>
        <button type="button" className="mt-2 font-semibold text-accent underline" onClick={() => void query.refetch()}>Retry</button>
      </div>
    );
  }

  const { members, managerRole } = query.data;
  if (!members.length) return <p className="text-sm text-muted">No active or suspended members are recorded for this Studio organization.</p>;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="px-2 py-2">Member</th>
              <th className="px-2 py-2">Email</th>
              <th className="px-2 py-2">Account</th>
              <th className="px-2 py-2">Studio role</th>
              <th className="px-2 py-2">Status</th>
              <th className="px-2 py-2">Management</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const isOwner = member.membershipRole === "owner";
              const protectedAdmin = managerRole === "admin" && member.membershipRole === "admin";
              const editable = !isOwner && !protectedAdmin && member.userId !== actor.userId;
              return (
                <tr key={member.userId} className="border-b border-line/70 align-top">
                  <td className="px-2 py-3 font-medium">{member.displayName || member.userId}</td>
                  <td className="px-2 py-3">{member.email}</td>
                  <td className="px-2 py-3">{member.accountType}</td>
                  <td className="px-2 py-3">
                    {editable ? (
                      <select
                        aria-label="Studio member role"
                        className="h-9 rounded-sm border border-line bg-elevated px-2 text-sm"
                        value={member.membershipRole}
                        disabled={update.isPending}
                        onChange={(event) => update.mutate({ userId: member.userId, membershipRole: event.target.value as typeof roleOptions[number] })}
                      >
                        {roleOptions.filter((role) => managerRole === "owner" || role !== "admin").map((role) => <option key={role} value={role}>{role}</option>)}
                      </select>
                    ) : member.membershipRole}
                  </td>
                  <td className="px-2 py-3">{member.status}</td>
                  <td className="px-2 py-3">
                    {editable ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {member.status === "active" ? (
                          <button type="button" className="rounded-sm border border-line px-2 py-1 text-xs font-semibold" disabled={update.isPending} onClick={() => update.mutate({ userId: member.userId, status: "suspended" })}>Suspend</button>
                        ) : (
                          <button type="button" className="rounded-sm border border-line px-2 py-1 text-xs font-semibold" disabled={update.isPending} onClick={() => update.mutate({ userId: member.userId, status: "active" })}>Reactivate</button>
                        )}
                        {removeTarget === member.userId ? (
                          <span className="flex items-center gap-1">
                            <button type="button" className="rounded-sm border border-danger px-2 py-1 text-xs font-semibold text-danger" disabled={update.isPending} onClick={() => update.mutate({ userId: member.userId, status: "removed" })}>Confirm remove</button>
                            <button type="button" className="px-2 py-1 text-xs underline" onClick={() => setRemoveTarget(null)}>Cancel</button>
                          </span>
                        ) : (
                          <button type="button" className="rounded-sm border border-line px-2 py-1 text-xs font-semibold" disabled={update.isPending} onClick={() => setRemoveTarget(member.userId)}>Remove</button>
                        )}
                      </div>
                    ) : <span className="text-xs text-muted">Owner-controlled</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Owners can assign admin roles. Admins can manage producer, DIT and member roles. Owner accounts and self-removal are protected. Every change is server-authorized and audited. New-member invitations remain disabled until the account onboarding and invitation-acceptance flow is connected.</p>
    </div>
  );
}

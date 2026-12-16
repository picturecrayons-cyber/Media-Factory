import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { BridgeActor } from "@/lib/bridge/session";
import { listStudioMembers } from "@/lib/bridge/studio-members";
import { updateStudioMemberRole, updateStudioMemberStatus, transferStudioOwnership, setStudioAdminPermission } from "@/lib/bridge/studio-membership-management";

const roleOptions = ["admin", "member", "producer", "dit"] as const;
const adminPermissionOptions = [
  "studio.members.manage_operational",
  "studio.invitations.manage_operational",
  "studio.production.assign",
  "studio.dit.assign",
] as const;

export function StudioMemberDesk({ actor }: { actor: BridgeActor }) {
  const queryClient = useQueryClient();
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [adminPermissions, setAdminPermissions] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<Record<string, string>>({});
  const [transferTarget, setTransferTarget] = useState("");
  const [transferConfirmation, setTransferConfirmation] = useState("");
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["bridge-studio-members", actor.organizationId],
    queryFn: () => listStudioMembers(),
    retry: 1,
  });

  const refresh = async () => {
    setError("");
    await queryClient.invalidateQueries({ queryKey: ["bridge-studio-members", actor.organizationId] });
  };
  const roleMutation = useMutation({
    mutationFn: (input: { targetUserId: string; role: "admin" | "member" | "producer" | "dit"; reason: string; confirmation: string }) =>
      updateStudioMemberRole({ data: input }),
    onSuccess: refresh,
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Role update failed"),
  });
  const statusMutation = useMutation({
    mutationFn: (input: { targetUserId: string; status: "active" | "suspended" | "removed"; reason: string; confirmation: string }) =>
      updateStudioMemberStatus({ data: input }),
    onSuccess: refresh,
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Access update failed"),
  });
  const adminPermissionMutation = useMutation({
    mutationFn: (input: { targetUserId: string; permission: typeof adminPermissionOptions[number]; enabled: boolean; reason: string; confirmation: "CONFIRM ADMIN PERMISSION CHANGE" }) =>
      setStudioAdminPermission({ data: input }),
    onSuccess: refresh,
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Admin permission update failed"),
  });
  const transferMutation = useMutation({
    mutationFn: (input: { targetUserId: string; reason: string; confirmation: string }) =>
      transferStudioOwnership({ data: input }),
    onSuccess: async () => {
      setTransferConfirmation("");
      setTransferTarget("");
      await refresh();
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Ownership transfer failed"),
  });

  if (query.isPending) return <p className="text-sm text-muted">Loading verified Studio members…</p>;
  if (query.isError) {
    return <p role="alert" className="text-sm text-muted">Studio membership is unavailable or this account lacks owner/admin permission. No member list was assumed.</p>;
  }

  const members = query.data.members;
  const currentMember = members.find((member) => member.userId === actor.userId);
  const isOwner = currentMember?.membershipRole === "owner";
  const isAdmin = currentMember?.membershipRole === "admin";
  const canManage = isOwner || (isAdmin && Boolean(currentMember?.adminPermissions.includes("studio.members.manage_operational")));
  if (!canManage) return <p className="text-sm text-muted">Only the active Studio owner or admin can manage organization membership.</p>;

  return (
    <div className="space-y-4">
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {members.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs text-muted">
              <th className="px-2 py-2">Member</th><th className="px-2 py-2">Email</th><th className="px-2 py-2">Account</th><th className="px-2 py-2">Studio role</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Management</th>
            </tr></thead>
            <tbody>
              {members.map((member) => {
                const isSelf = member.userId === actor.userId;
                const protectedTarget = member.membershipRole === "owner" || (isAdmin && member.membershipRole === "admin");
                const canEdit = !isSelf && !protectedTarget && member.status !== "removed";
                const selectedRole = roles[member.userId] ?? member.membershipRole;
                const confirmKey = `${member.userId}:role`;
                return (
                  <tr key={member.userId} className="border-b border-line/70 align-top">
                    <td className="px-2 py-3 font-medium">{member.displayName || member.userId}{isSelf ? " (you)" : ""}</td>
                    <td className="px-2 py-3">{member.email}</td>
                    <td className="px-2 py-3">{member.accountType}</td>
                    <td className="px-2 py-3 capitalize">{member.membershipRole}</td>
                    <td className="px-2 py-3 capitalize">{member.status}</td>
                    <td className="px-2 py-3">
                      {canEdit ? (
                        <details className="min-w-64">
                          <summary className="cursor-pointer font-semibold text-accent">Manage access</summary>
                          <div className="mt-3 space-y-3 rounded-lg border border-line bg-[#fbfdfe] p-3">
                            <label className="block text-xs font-medium">Studio role
                              <select value={selectedRole} onChange={(event) => setRoles((current) => ({ ...current, [member.userId]: event.target.value }))} className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2 text-sm">
                                {roleOptions.filter((role) => isOwner || role !== "admin").map((role) => <option key={role} value={role}>{role}</option>)}
                              </select>
                            </label>
                            <label className="block text-xs font-medium">Reason (required)
                              <input value={confirmation[`${member.userId}:reason`] ?? ""} onChange={(event) => setConfirmation((current) => ({ ...current, [`${member.userId}:reason`]: event.target.value }))} className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2 text-sm" placeholder="Explain the access change" />
                            </label>
                            <label className="block text-xs font-medium">Type CONFIRM ROLE CHANGE
                              <input value={confirmation[confirmKey] ?? ""} onChange={(event) => setConfirmation((current) => ({ ...current, [confirmKey]: event.target.value }))} className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2 text-sm" />
                            </label>
                            <button type="button" disabled={roleMutation.isPending || member.status !== "active" || selectedRole === member.membershipRole || (confirmation[confirmKey] ?? "") !== "CONFIRM ROLE CHANGE" || (confirmation[`${member.userId}:reason`] ?? "").trim().length < 8} onClick={() => roleMutation.mutate({ targetUserId: member.userId, role: selectedRole as typeof roleOptions[number], reason: confirmation[`${member.userId}:reason`] ?? "", confirmation: confirmation[confirmKey] ?? "" })} className="rounded-md bg-[#007291] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Save role</button>
                            {isOwner && member.membershipRole === "admin" ? (
                              <div className="space-y-2 border-t border-line pt-3">
                                <p className="text-xs font-semibold">Owner-granted Admin permissions</p>
                                <select className="h-9 w-full rounded-md border border-line bg-white px-2 text-xs" value={adminPermissions[member.userId] ?? adminPermissionOptions[0]} onChange={(event) => setAdminPermissions((current) => ({ ...current, [member.userId]: event.target.value }))}>
                                  {adminPermissionOptions.map((permission) => <option key={permission} value={permission}>{permission}</option>)}
                                </select>
                                <p className="text-xs text-muted">Active: {member.adminPermissions.length ? member.adminPermissions.join(", ") : "No permissions granted"}</p>
                                <label className="block text-xs font-medium">Type CONFIRM ADMIN PERMISSION CHANGE
                                  <input value={confirmation[member.userId + ":admin-permission"] ?? ""} onChange={(event) => setConfirmation((current) => ({ ...current, [member.userId + ":admin-permission"]: event.target.value }))} className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2 text-sm" />
                                </label>
                                <button type="button" disabled={adminPermissionMutation.isPending || (confirmation[member.userId + ":admin-permission"] ?? "") !== "CONFIRM ADMIN PERMISSION CHANGE" || (confirmation[member.userId + ":reason"] ?? "").trim().length < 8} onClick={() => adminPermissionMutation.mutate({ targetUserId: member.userId, permission: (adminPermissions[member.userId] ?? adminPermissionOptions[0]) as typeof adminPermissionOptions[number], enabled: !member.adminPermissions.includes(adminPermissions[member.userId] ?? adminPermissionOptions[0]), reason: confirmation[member.userId + ":reason"] ?? "", confirmation: "CONFIRM ADMIN PERMISSION CHANGE" })} className="rounded-md border border-line px-3 py-2 text-xs font-semibold disabled:opacity-40">{member.adminPermissions.includes(adminPermissions[member.userId] ?? adminPermissionOptions[0]) ? "Revoke selected permission" : "Grant selected permission"}</button>
                              </div>
                            ) : null}

                            {member.status === "active" ? (
                              <button type="button" disabled={statusMutation.isPending || (confirmation[`${member.userId}:access`] ?? "") !== "CONFIRM ACCESS CHANGE" || (confirmation[`${member.userId}:reason`] ?? "").trim().length < 8} onClick={() => statusMutation.mutate({ targetUserId: member.userId, status: "suspended", reason: confirmation[`${member.userId}:reason`] ?? "", confirmation: confirmation[`${member.userId}:access`] ?? "" })} className="ml-2 rounded-md border border-line px-3 py-2 text-xs font-semibold disabled:opacity-40">Suspend</button>
                            ) : (
                              <button type="button" disabled={statusMutation.isPending || (confirmation[`${member.userId}:access`] ?? "") !== "CONFIRM ACCESS CHANGE" || (confirmation[`${member.userId}:reason`] ?? "").trim().length < 8} onClick={() => statusMutation.mutate({ targetUserId: member.userId, status: "active", reason: confirmation[`${member.userId}:reason`] ?? "", confirmation: "CONFIRM ACCESS CHANGE" })} className="ml-2 rounded-md border border-line px-3 py-2 text-xs font-semibold disabled:opacity-40">Reactivate</button>
                            )}
                            <label className="block text-xs font-medium">Type CONFIRM ACCESS CHANGE
                              <input value={confirmation[`${member.userId}:access`] ?? ""} onChange={(event) => setConfirmation((current) => ({ ...current, [`${member.userId}:access`]: event.target.value }))} className="mt-1 h-9 w-full rounded-md border border-line bg-white px-2 text-sm" />
                            </label>
                            <button type="button" disabled={statusMutation.isPending || member.status === "removed" || (confirmation[`${member.userId}:access`] ?? "") !== "CONFIRM ACCESS CHANGE" || (confirmation[`${member.userId}:reason`] ?? "").trim().length < 8} onClick={() => statusMutation.mutate({ targetUserId: member.userId, status: "removed", reason: confirmation[`${member.userId}:reason`] ?? "", confirmation: "CONFIRM ACCESS CHANGE" })} className="rounded-md border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-40">Remove access</button>
                          </div>
                        </details>
                      ) : <span className="text-xs text-muted">{isSelf ? "Your own access cannot be changed here" : "Owner/Admin protection applies"}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted">No active or suspended members are recorded for this Studio organization.</p>}

      {isOwner ? (
        <section className="rounded-lg border border-[#cbdde5] bg-[#f7fbfd] p-4">
          <h4 className="text-sm font-semibold">Transfer Studio ownership</h4>
          <p className="mt-1 text-xs leading-5 text-muted">Only an existing active member can become owner. The current owner becomes an Admin. This action requires an exact typed confirmation and is recorded in the audit log.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">New owner
              <select value={transferTarget} onChange={(event) => { setTransferTarget(event.target.value); setTransferConfirmation(""); }} className="mt-1 h-10 w-full rounded-md border border-line bg-white px-2 text-sm">
                <option value="">Select active member</option>
                {members.filter((member) => member.userId !== actor.userId && member.status === "active").map((member) => <option key={member.userId} value={member.userId}>{member.displayName} · {member.membershipRole}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium">Type the exact confirmation
              <input value={transferConfirmation} onChange={(event) => setTransferConfirmation(event.target.value)} placeholder={transferTarget ? `TRANSFER OWNERSHIP TO ${transferTarget}` : "Select a member first"} className="mt-1 h-10 w-full rounded-md border border-line bg-white px-2 text-sm" />
            </label>
          </div>
          <label className="mt-3 block text-xs font-medium">Reason (required)
            <input value={confirmation["transfer:reason"] ?? ""} onChange={(event) => setConfirmation((current) => ({ ...current, "transfer:reason": event.target.value }))} className="mt-1 h-10 w-full rounded-md border border-line bg-white px-2 text-sm" placeholder="Explain why ownership is being transferred" />
          </label>
          <button type="button" disabled={!transferTarget || transferConfirmation !== `TRANSFER OWNERSHIP TO ${transferTarget}` || (confirmation["transfer:reason"] ?? "").trim().length < 8 || transferMutation.isPending} onClick={() => transferMutation.mutate({ targetUserId: transferTarget, reason: confirmation["transfer:reason"] ?? "", confirmation: transferConfirmation })} className="mt-3 rounded-md bg-[#7a3f13] px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-40">{transferMutation.isPending ? "Transferring…" : "Confirm ownership transfer"}</button>
        </section>
      ) : null}
      <p className="border-t border-line pt-3 text-xs leading-5 text-muted">Only existing Studio memberships can be managed here. Studio Admin permissions are deny-by-default and must be granted individually by the Owner. Studio roles remain separate from internal Bridge QC, Legal, Finance and Admin reviewer roles.</p>
    </div>
  );
}

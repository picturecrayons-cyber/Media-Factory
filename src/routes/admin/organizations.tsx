import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { listBridgeOrganizations, setBridgeOrganizationMembership } from "@/lib/bridge/user-management";

export const Route = createFileRoute("/admin/organizations")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Organizations,
});

function Organizations() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Studio Organisations"><OrganizationsBody /></BridgeShell>}
    </RequireBridge>
  );
}

function OrganizationsBody() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [statusDrafts, setStatusDrafts] = useState<Record<string, string>>({});
  const organizationsQ = useQuery({
    queryKey: ["bridge-admin-organizations", query],
    queryFn: () => listBridgeOrganizations({ data: { query } }),
    retry: false,
  });
  const membershipMutation = useMutation({
    mutationFn: (input: { targetUserId: string; organizationId: string; status: "active" | "suspended" | "removed" }) =>
      setBridgeOrganizationMembership({ data: input }),
    onSuccess: async () => {
      toast.success("Membership status updated and audited");
      await queryClient.invalidateQueries({ queryKey: ["bridge-admin-organizations"] });
      await queryClient.invalidateQueries({ queryKey: ["bridge-authoritative-user-directory"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Membership update failed"),
  });
  const organizations = organizationsQ.data?.organizations ?? [];

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Organisation register</h2>
        <p className="mt-1 text-sm text-muted">View verified organisation membership and title associations. This workspace does not transfer film ownership or change title records.</p>
        <label className="mt-4 block text-xs font-semibold text-muted">
          Search organisations
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Organisation name…" className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg" />
        </label>
      </section>
      {organizationsQ.isPending ? <p className="text-sm text-muted">Loading organisations…</p> : null}
      {organizationsQ.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Organisation inventory unavailable: {organizationsQ.error.message}</p> : null}
      {!organizationsQ.isPending && !organizationsQ.isError && organizations.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No organisations match this search.</p> : null}
      {organizations.map((organization) => (
        <section key={organization.id} className="rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">{organization.legalName}</h3>
              <p className="mt-1 text-xs text-muted">{organization.organizationType} · {organization.status}</p>
              <p className="mt-1 break-all font-mono text-[11px] text-muted">{organization.id}</p>
            </div>
            <div className="flex gap-4 text-right">
              <div><p className="text-xs text-muted">Active members</p><p className="text-xl font-semibold tabular-nums">{organization.activeMembers}</p></div>
              <div><p className="text-xs text-muted">Linked titles</p><p className="text-xl font-semibold tabular-nums">{organization.titleCount}</p></div>
            </div>
          </div>
          <div className="mt-4 space-y-2 border-t border-line pt-4">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted">Memberships</h4>
            {organization.members.length === 0 ? <p className="text-sm text-muted">No non-removed memberships.</p> : null}
            {organization.members.map((member) => {
              const key = organization.id + ":" + member.userId;
              const current = Object.prototype.hasOwnProperty.call(statusDrafts, key) ? statusDrafts[key] : member.status;
              const changed = current !== member.status;
              const owner = member.membershipRole === "owner";
              return (
                <div key={member.userId} className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-[1fr_180px_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{member.displayName || member.email}</p>
                    <p className="break-all text-xs text-muted">{member.email} · {member.membershipRole}</p>
                  </div>
                  <select value={current} disabled={owner} onChange={(event) => setStatusDrafts((old) => ({ ...old, [key]: event.target.value }))} className="h-9 rounded-lg border border-line bg-elevated px-2 text-sm disabled:opacity-60">
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                    <option value="removed">Removed</option>
                  </select>
                  <Button size="sm" variant="outline" disabled={owner || !changed || membershipMutation.isPending} onClick={() => membershipMutation.mutate({ targetUserId: member.userId, organizationId: organization.id, status: current as "active" | "suspended" | "removed" })}>Save</Button>
                  {owner ? <p className="text-xs text-muted sm:col-span-3">Owner membership is protected. Transfer ownership through the separately audited ownership-transfer workflow.</p> : null}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

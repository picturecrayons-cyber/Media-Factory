import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { INTERNAL_ROLES, type InternalRole } from "@/lib/bridge/types";
import {
  listBridgeUsers,
  setBridgeAccountSuspension,
  setBridgeInternalRole,
} from "@/lib/bridge/user-management";
import { inviteInternalRole } from "@/lib/bridge/profiles";

export const Route = createFileRoute("/admin/users")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: UsersAccess,
});

type AccountFilter = "all" | "independent_creator" | "studio" | "buyer" | "investor" | "internal";
const FILTERS: Array<{ value: AccountFilter; label: string }> = [
  { value: "all", label: "All accounts" },
  { value: "independent_creator", label: "Creators" },
  { value: "studio", label: "Studios" },
  { value: "buyer", label: "Buyers" },
  { value: "investor", label: "Investors" },
  { value: "internal", label: "Internal team" },
];
const GRANTABLE_ROLES = INTERNAL_ROLES.filter((role) => role !== "super_admin");

function UsersAccess() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Users & Access">
          <UsersAccessBody actorUserId={actor.userId} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function UsersAccessBody({ actorUserId }: { actorUserId: string }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AccountFilter>("all");
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});
  const [suspensionReasons, setSuspensionReasons] = useState<Record<string, string>>({});
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<InternalRole, "super_admin">>("viewer");

  const usersQ = useQuery({
    queryKey: ["bridge-authoritative-user-directory", query],
    queryFn: () => listBridgeUsers({ data: { query, limit: 100, offset: 0 } }),
    retry: false,
  });
  const users = usersQ.data?.users ?? [];
  const visible = useMemo(() => users.filter((user) => {
    if (filter === "all") return true;
    if (filter === "internal") return Boolean(user.internalRole);
    return !user.internalRole && user.accountType === filter;
  }), [users, filter]);

  const roleMutation = useMutation({
    mutationFn: (input: { targetUserId: string; role: InternalRole | null }) =>
      setBridgeInternalRole({ data: input }),
    onSuccess: async () => {
      toast.success("Internal role updated and audited");
      await queryClient.invalidateQueries({ queryKey: ["bridge-authoritative-user-directory"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Role update failed"),
  });

  const suspensionMutation = useMutation({
    mutationFn: (input: { targetUserId: string; suspended: boolean; reason: string }) =>
      setBridgeAccountSuspension({ data: input }),
    onSuccess: async () => {
      toast.success("Account status updated and audited");
      await queryClient.invalidateQueries({ queryKey: ["bridge-authoritative-user-directory"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Account status update failed"),
  });

  const inviteMutation = useMutation({
    mutationFn: () => inviteInternalRole({ data: { email: inviteEmail.trim(), role: inviteRole } }),
    onSuccess: async () => {
      toast.success("Internal invitation sent");
      setInviteEmail("");
      await queryClient.invalidateQueries({ queryKey: ["bridge-authoritative-user-directory"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Invitation failed"),
  });

  const verifiedCount = users.filter((user) => user.verificationStatus === "VERIFIED").length;
  const reviewCount = users.length - verifiedCount;

  return (
    <div className="space-y-6">
      <section className="grid gap-3 sm:grid-cols-3">
        <Metric label="Auth accounts" value={usersQ.isPending ? "…" : String(usersQ.data?.total ?? 0)} />
        <Metric label="Verified identities" value={usersQ.isPending ? "…" : String(verifiedCount)} />
        <Metric label="Needs identity review" value={usersQ.isPending ? "…" : String(reviewCount)} />
      </section>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <div className="mb-4">
          <h2 className="font-display text-xl font-semibold">Internal team invitations</h2>
          <p className="mt-1 text-sm text-muted">Invite operational staff with least-privilege roles. Super Admin cannot be granted through invitations.</p>
        </div>
        <form className="grid gap-3 sm:grid-cols-[1fr_220px_auto]" onSubmit={(event) => { event.preventDefault(); inviteMutation.mutate(); }}>
          <label className="text-xs font-semibold text-muted">
            Email address
            <input type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="colleague@company.com" className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg" />
          </label>
          <label className="text-xs font-semibold text-muted">
            Internal role
            <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as Exclude<InternalRole, "super_admin">)} className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg">
              {GRANTABLE_ROLES.map((role) => <option key={role} value={role}>{role.replaceAll("_", " ")}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <Button type="submit" disabled={inviteMutation.isPending || !inviteEmail.trim()}>{inviteMutation.isPending ? "Sending…" : "Send invitation"}</Button>
          </div>
        </form>
      </section>

      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold">Account directory</h2>
            <p className="mt-1 text-sm text-muted">Bridge is the single authority for internal roles. Auth-only identities remain unlinked until verified.</p>
          </div>
          <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">AAL2 · Server-authorized</span>
        </div>
        <label className="block text-xs font-semibold text-muted">
          Search by name, email or account ID
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search users…" className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg" />
        </label>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <button key={item.value} type="button" onClick={() => setFilter(item.value)} className={filter === item.value ? "rounded-full bg-fg px-3 py-1.5 text-xs font-semibold text-bg" : "rounded-full border border-line px-3 py-1.5 text-xs text-muted"}>
              {item.label}
            </button>
          ))}
        </div>
        {usersQ.isPending ? <p className="text-sm text-muted">Loading authenticated user inventory…</p> : null}
        {usersQ.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">User inventory unavailable: {usersQ.error.message}</p> : null}
        {!usersQ.isPending && !usersQ.isError && visible.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No accounts match this filter.</p> : null}
        <div className="space-y-3">
          {visible.map((user) => {
            const isLinked = Boolean(user.linkedAuthIdentity && user.userId);
            const isProtected = user.internalRole === "super_admin";
            const draft = Object.prototype.hasOwnProperty.call(roleDrafts, user.userId) ? roleDrafts[user.userId] : (user.internalRole ?? "");
            const reason = suspensionReasons[user.userId] ?? "";
            const roleChanged = draft !== (user.internalRole ?? "");
            return (
              <article key={user.authUserId} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-semibold">{user.displayName || "Unnamed account"}</h3>
                    <p className="break-all text-sm text-muted">{user.email || "No email recorded"}</p>
                    <p className="mt-1 text-xs text-muted">{user.accountType.replaceAll("_", " ")} · {user.verificationStatus.replaceAll("_", " ")}</p>
                    {user.organizationName ? <p className="mt-1 text-xs text-muted">{user.organizationName} · {user.membershipRole || "membership role unavailable"} · {user.membershipStatus || "membership status unavailable"}</p> : null}
                    <p className="mt-1 text-xs text-muted">{user.lastSignInAt ? `Last sign-in: ${new Date(user.lastSignInAt).toLocaleString()}` : "No sign-in timestamp available"}</p>
                  </div>
                  <span className={user.suspended ? "rounded-full border border-amber-500/40 px-3 py-1 text-xs text-amber-600" : "rounded-full border border-line px-3 py-1 text-xs text-muted"}>
                    {user.suspended ? "Suspended" : "Not suspended"}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 border-t border-line pt-3 lg:grid-cols-[1fr_1fr]">
                  <div>
                    <label className="block text-xs font-semibold text-muted">
                      Internal role
                      <select
                        value={draft}
                        disabled={!isLinked || isProtected || !user.emailVerified}
                        onChange={(event) => setRoleDrafts((current) => ({ ...current, [user.userId]: event.target.value }))}
                        className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg disabled:opacity-60"
                      >
                        <option value="">No internal role</option>
                        {GRANTABLE_ROLES.map((role) => <option key={role} value={role}>{role.replaceAll("_", " ")}</option>)}
                        {isProtected ? <option value="super_admin">Super Admin · protected identity</option> : null}
                      </select>
                    </label>
                    {isProtected ? <p className="mt-1 text-xs text-muted">Protected Super Admin identity. Role changes are locked here.</p> : null}
                    <Button className="mt-2" size="sm" variant="outline" disabled={!isLinked || isProtected || !user.emailVerified || !roleChanged || roleMutation.isPending} onClick={() => roleMutation.mutate({ targetUserId: user.userId, role: draft ? draft as InternalRole : null })}>Save role</Button>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-muted">
                      Suspension / restoration reason
                      <input value={reason} onChange={(event) => setSuspensionReasons((current) => ({ ...current, [user.userId]: event.target.value }))} maxLength={500} placeholder="Required audit reason (minimum 5 characters)" className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3 text-sm text-fg" />
                    </label>
                    <Button className="mt-2" size="sm" variant="outline" disabled={!isLinked || isProtected || user.userId === actorUserId || reason.trim().length < 5 || suspensionMutation.isPending} onClick={() => suspensionMutation.mutate({ targetUserId: user.userId, suspended: !user.suspended, reason: reason.trim() })}>
                      {user.suspended ? "Restore account" : "Suspend account"}
                    </Button>
                  </div>
                </div>
                {!isLinked ? <p className="mt-3 text-xs text-muted">No verified Bridge ↔ Auth identity link. Governance changes are disabled until identity reconciliation is completed.</p> : null}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p></div>;
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { BridgeActor } from "@/lib/bridge/session";
import { assignStudioMembership, listStudioMembers, removeStudioMembership } from "@/lib/bridge/studio-members";
import type { MembershipRole } from "@/lib/bridge/types";

/** Minimal studio membership management (Owner/Admin). Server enforces:
 * Owner-only Admin/Owner grants, no self-change, last-owner guard, audit. */
export function StudioMembersPanel({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MembershipRole>("producer");
  const query = useQuery({ queryKey: ["studio-members", actor.userId], queryFn: () => listStudioMembers(), retry: 1 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["studio-members"] });
  const assign = useMutation({
    mutationFn: () => assignStudioMembership({ data: { email, membershipRole: role, confirm: true } }),
    onSuccess: () => { toast("Membership saved"); setEmail(""); refresh(); },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not save membership"),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => removeStudioMembership({ data: { userId, confirm: true } }),
    onSuccess: () => { toast("Membership removed"); refresh(); },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not remove membership"),
  });
  const roleOptions: MembershipRole[] = actor.membershipRole === "owner"
    ? ["owner", "admin", "producer", "dit", "member"]
    : ["producer", "dit", "member"];
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (window.confirm(`Assign ${email} as studio ${role}?`)) assign.mutate();
  }
  return (
    <section aria-label="Studio members" className="space-y-4">
      <p className="text-sm text-muted">
        Producer, DIT and Member roles are operational only — no licence, revenue or legal-document powers.
        Only the studio Owner can grant Admin or Owner.
      </p>
      {query.isPending ? <p className="text-sm text-muted">Loading members…</p> : null}
      {query.isError ? <p role="alert" className="text-sm text-accent">Could not load members.</p> : null}
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {(query.data?.members ?? []).map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="text-sm">
              <strong>{m.displayName}</strong> · {m.email}
              <span className="text-muted"> · {m.membershipRole} · {m.status}</span>
            </span>
            {m.status === "active" && m.userId !== actor.userId ? (
              <button type="button" disabled={remove.isPending}
                onClick={() => { if (window.confirm(`Remove ${m.displayName} from this studio?`)) remove.mutate(m.userId); }}
                className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold">
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2 rounded-2xl border border-line bg-surface p-4">
        <label className="text-sm">
          Member email (must already have a Studio profile)
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            className="mt-1 h-11 w-full min-w-64 rounded-lg border border-line-strong bg-elevated px-3" />
        </label>
        <label className="text-sm">
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as MembershipRole)}
            className="mt-1 h-11 rounded-lg border border-line-strong bg-elevated px-3">
            {roleOptions.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <button type="submit" disabled={assign.isPending} className="h-11 rounded-full bg-fg px-5 text-sm font-semibold text-bg">
          Assign member
        </button>
      </form>
    </section>
  );
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTitleWorkflow } from "@/lib/bridge/workflow";
import {
  getFounderRightsApprovals,
  recordFounderRightsApproval,
  type FounderApprovalGate,
} from "@/lib/bridge/founder-rights-approvals";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";

export function FounderRightsApprovalPanel({ title, actor }: { title: BridgeTitle; actor: BridgeActor }) {
  const qc = useQueryClient();
  const [grantId, setGrantId] = useState("");
  const [note, setNote] = useState("");
  const workflow = useQuery({
    queryKey: ["title-workflow", title.id, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
  });
  const approvals = useQuery({
    queryKey: ["founder-rights-approvals", title.id],
    queryFn: () => getFounderRightsApprovals({ data: { titleId: title.id } }),
  });
  const grants = workflow.data?.grants ?? [];
  const selectedId = grantId || grants.find((grant) => grant.status === "DRAFT")?.id || "";
  const selected = grants.find((grant) => grant.id === selectedId);
  const readiness = selected ? approvals.data?.readinessByGrant?.[selected.id] : undefined;
  const records = approvals.data?.approvals.filter((row) => row.grant_id === selectedId) ?? [];
  const ownership = records.find((row) => row.approval_gate === "OWNERSHIP");
  const legalScope = records.find((row) => row.approval_gate === "LEGAL_SCOPE");
  const blockers = readiness?.legalScopeBlockers ?? [];
  const save = useMutation({
    mutationFn: (gate: FounderApprovalGate) => recordFounderRightsApproval({
      data: { titleId: title.id, grantId: selectedId, gate, note: note.trim() },
    }),
    onSuccess: async () => {
      setNote("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["founder-rights-approvals", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", title.id] }),
      ]);
    },
  });

  if (actor.internalRole !== "super_admin" || title.id !== "f15e0a5385aaf8365f6ad730de747da0") return null;

  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface p-4" aria-labelledby="founder-rights-approval-heading">
      <div>
        <h2 id="founder-rights-approval-heading" className="text-base font-semibold">Founder rights approvals — Pranayam 1947</h2>
        <p className="mt-1 text-xs text-muted">Two separate acknowledgements by the same verified Founder account. These records do not verify missing documents, change grant status, activate a licence or publish to Crayons Loop.</p>
      </div>
      {workflow.isPending || approvals.isPending ? <p className="text-sm text-muted">Loading rights records…</p> : null}
      {workflow.isError || approvals.isError ? <p role="alert" className="text-sm text-red-600">Could not load rights approval records. Refresh and retry.</p> : null}
      {grants.length ? (
        <label className="block text-sm">
          Existing rights grant
          <select className="mt-1 h-10 w-full rounded-lg border border-line bg-elevated px-3" value={selectedId} onChange={(event) => setGrantId(event.target.value)}>
            {grants.map((grant) => <option key={grant.id} value={grant.id}>{grant.status} · {grant.id}</option>)}
          </select>
        </label>
      ) : !workflow.isPending ? <p className="text-sm text-muted">No rights grant records found.</p> : null}
      {selected ? (
        <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
          <p>Grant status: <strong>{selected.status}</strong></p>
          <p>Language: {selected.languages?.join(", ") || "Not recorded"}</p>
          <p>Territory: {selected.territories?.join(", ") || "Not recorded"}</p>
          <p>Platforms: {selected.media?.join(", ") || "Not recorded"}</p>
          <div className="border-t border-line pt-2">
            <p>Gate 1 — Founder ownership acknowledgement: <strong>{readiness?.ownershipCurrent ? "RECORDED" : "PENDING"}</strong></p>
            {ownership ? <p className="text-xs text-muted">Recorded {new Date(ownership.approved_at).toLocaleString()}</p> : null}
            <p className="mt-2">Gate 2 — Founder legal-scope acknowledgement: <strong>{readiness?.legalScopeCurrent ? "RECORDED" : "PENDING / BLOCKED"}</strong></p>
            {legalScope ? <p className="text-xs text-muted">Recorded {new Date(legalScope.approved_at).toLocaleString()}</p> : null}
          </div>
          {blockers.length ? (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted">{blockers.map((item) => <li key={item}>{item}</li>)}</ul>
          ) : null}
        </div>
      ) : null}
      <label className="block text-sm">
        Founder acknowledgement note
        <textarea className="mt-1 min-h-20 w-full rounded-lg border border-line bg-elevated p-3" value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50" disabled={!selected || selected.status !== "DRAFT" || !readiness?.ownershipDeclarationFound || Boolean(readiness?.ownershipCurrent) || note.trim().length < 8 || save.isPending} onClick={() => save.mutate("OWNERSHIP")}>
          {save.isPending ? "Saving…" : "Record Gate 1"}
        </button>
        <button type="button" className="rounded-lg bg-fg px-3 py-2 text-sm text-bg disabled:opacity-50" disabled={!selected || selected.status !== "DRAFT" || !readiness?.ownershipCurrent || blockers.length > 0 || Boolean(readiness?.legalScopeCurrent) || note.trim().length < 8 || save.isPending} onClick={() => save.mutate("LEGAL_SCOPE")}>
          Record Gate 2
        </button>
      </div>
      {save.isError ? <p role="alert" className="text-sm text-red-600">{save.error instanceof Error ? save.error.message : "Approval could not be recorded."}</p> : null}
      <p className="text-xs text-muted">Do not submit either gate until the Founder has reviewed the underlying evidence. Gate 2 remains blocked when the title language and grant scope do not match.</p>
    </section>
  );
}

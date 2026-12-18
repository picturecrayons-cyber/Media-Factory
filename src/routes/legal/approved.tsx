import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listApprovedLegalRecordsReadOnly } from "@/lib/bridge/legal-reviewer";

export const Route = createFileRoute("/legal/approved")({ component: ApprovedLegalRecords });

function ApprovedLegalRecords() {
  return <RequireBridge allow="internal">{(actor) => actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin"
    ? <BridgeShell actor={actor} title="Approved Legal Records"><ApprovedLegalRecordsBody /></BridgeShell>
    : <p role="alert">Legal Reviewer access required.</p>}</RequireBridge>;
}

function ApprovedLegalRecordsBody() {
  const query = useQuery({ queryKey: ["legal-approved-records"], queryFn: () => listApprovedLegalRecordsReadOnly() });
  if (query.isPending) return <p>Loading approved legal records…</p>;
  if (query.isError) return <p role="alert">Approved legal records could not be loaded. Access and server errors are not hidden.</p>;
  const rows = query.data ?? [];
  return <section className="space-y-4">
    <p className="text-sm text-muted">This view includes only rows with a persisted legal case status of APPROVED. It does not imply rights scope coverage, QC clearance, publication eligibility or delivery readiness.</p>
    {rows.length ? <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-sm">
      <thead><tr><th className="p-3">Title</th><th className="p-3">Language</th><th className="p-3">Title status</th><th className="p-3">Legal status</th><th className="p-3">Reviewed at</th></tr></thead>
      <tbody>{rows.map((row:any)=><tr key={row.id} className="border-t border-line">
        <td className="p-3 font-medium">{row.title_name}<div className="text-xs text-muted">{row.title_id}</div></td>
        <td className="p-3">{row.language}</td><td className="p-3">{row.title_status}</td><td className="p-3">{row.legal_status}</td><td className="p-3">{row.reviewed_at ? new Date(row.reviewed_at).toLocaleString() : "Not recorded"}</td>
      </tr>)}</tbody>
    </table></div> : <p>No APPROVED legal case records exist.</p>}
  </section>;
}

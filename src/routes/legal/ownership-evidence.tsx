import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listOwnershipEvidenceReadOnly } from "@/lib/bridge/legal-reviewer";

export const Route = createFileRoute("/legal/ownership-evidence")({ component: OwnershipEvidence });

function OwnershipEvidence() {
  return <RequireBridge allow="internal">{(actor) => actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin"
    ? <BridgeShell actor={actor} title="Ownership Evidence"><OwnershipEvidenceBody /></BridgeShell>
    : <p role="alert">Legal Reviewer access required.</p>}</RequireBridge>;
}

function OwnershipEvidenceBody() {
  const query = useQuery({ queryKey: ["legal-owner-evidence"], queryFn: () => listOwnershipEvidenceReadOnly() });
  if (query.isPending) return <p>Loading ownership submissions…</p>;
  if (query.isError) return <p role="alert">Ownership submissions could not be loaded. Access and server errors are not hidden.</p>;
  const rows = query.data ?? [];
  return <section className="space-y-4">
    <p className="text-sm text-muted">Read-only owner submissions. DRAFT or SUBMITTED evidence is not treated as verified ownership or legal approval.</p>
    {rows.length ? <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-sm">
      <thead><tr><th className="p-3">Title</th><th className="p-3">Language</th><th className="p-3">Title status</th><th className="p-3">Submission status</th><th className="p-3">Owner evidence details</th><th className="p-3">Submitted</th><th className="p-3">Updated</th></tr></thead>
      <tbody>{rows.map((row:any)=><tr key={row.id} className="border-t border-line align-top">
        <td className="p-3 font-medium">{row.title_name}<div className="text-xs text-muted">{row.title_id}</div></td><td className="p-3">{row.title_language}</td><td className="p-3">{row.title_status}</td><td className="p-3">{row.submission_status}</td>
        <td className="p-3"><pre className="max-w-lg whitespace-pre-wrap break-words text-xs">{JSON.stringify(row.details ?? {},null,2)}</pre></td>
        <td className="p-3">{row.submitted_at ? new Date(row.submitted_at).toLocaleString() : "Not submitted"}</td><td className="p-3">{new Date(row.updated_at).toLocaleString()}</td>
      </tr>)}</tbody>
    </table></div> : <p>No owner submission records are available.</p>}
  </section>;
}

import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listLegalCasesReadOnly } from "@/lib/bridge/legal-reviewer";

export const Route = createFileRoute("/legal/cases")({ component: LegalCases });

function LegalCases() {
  return <RequireBridge allow="internal">{(actor) => actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin"
    ? <BridgeShell actor={actor} title="Legal Cases"><LegalCasesBody /></BridgeShell>
    : <p role="alert">Legal Reviewer access required.</p>}</RequireBridge>;
}

function LegalCasesBody() {
  const query = useQuery({ queryKey: ["legal-reviewer-cases"], queryFn: () => listLegalCasesReadOnly() });
  if (query.isPending) return <p>Loading legal cases…</p>;
  if (query.isError) return <p role="alert">Legal cases could not be loaded. Access and server errors are not hidden.</p>;
  const rows = query.data ?? [];
  return <section className="space-y-4">
    <p className="text-sm text-muted">Read-only persisted legal case records. This page does not approve, reject or change rights.</p>
    {rows.length ? <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-sm">
      <thead><tr><th className="p-3">Title</th><th className="p-3">Language</th><th className="p-3">Title status</th><th className="p-3">Legal status</th><th className="p-3">Classification</th><th className="p-3">Evidence</th><th className="p-3">Restrictions</th><th className="p-3">Reviewed</th></tr></thead>
      <tbody>{rows.map((row:any)=><tr key={row.id} className="border-t border-line align-top">
        <td className="p-3 font-medium">{row.title_name}<div className="text-xs text-muted">{row.title_id}</div></td>
        <td className="p-3">{row.title_language}</td><td className="p-3">{row.title_status}</td><td className="p-3">{row.status}</td>
        <td className="p-3">{row.classification ?? "—"}</td><td className="p-3"><pre className="max-w-sm whitespace-pre-wrap break-words text-xs">{JSON.stringify(row.evidence ?? [],null,2)}</pre></td>
        <td className="p-3"><pre className="max-w-sm whitespace-pre-wrap break-words text-xs">{JSON.stringify(row.restrictions ?? [],null,2)}</pre></td>
        <td className="p-3">{row.reviewed_at ? new Date(row.reviewed_at).toLocaleString() : "Not reviewed"}</td>
      </tr>)}</tbody>
    </table></div> : <p>No legal case records are available.</p>}
  </section>;
}

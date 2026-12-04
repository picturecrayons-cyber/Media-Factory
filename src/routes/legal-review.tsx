import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import {
  decideOwnerLegalPackage,
  getOwnerLegalPackageForReview,
  listOwnerLegalReviewQueue,
} from "@/lib/bridge/owner-legal-package";
import { requestCreatorDocumentDownload } from "@/lib/bridge/creator-documents";

export const Route = createFileRoute("/legal-review")({ component: LegalReviewPage });

function LegalReviewPage() {
  return (
    <RequireBridge allow="internal">
      {(actor) => (
        <BridgeShell actor={actor} title="Independent Legal Review">
          {actor.internalRole === "legal_reviewer" ? <LegalReviewDesk /> : (
            <section className="rounded-2xl border border-line bg-surface p-6">
              <h2 className="font-display text-xl font-semibold">Legal Reviewer access required</h2>
              <p className="mt-2 text-sm text-muted">Only the independently assigned Legal Reviewer role can inspect or decide confidential ownership evidence.</p>
            </section>
          )}
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function LegalReviewDesk() {
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const client = useQueryClient();
  const queue = useQuery({ queryKey: ["owner-legal-review-queue"], queryFn: () => listOwnerLegalReviewQueue() });
  const detail = useQuery({
    queryKey: ["owner-legal-package", selected],
    queryFn: () => getOwnerLegalPackageForReview({ data: { packageId: selected! } }),
    enabled: Boolean(selected),
  });
  const snapshot = detail.data?.package?.package_snapshot as {
    evidence?: Array<{ documentId: string; fileName: string; documentType: string; evidenceType: string }>;
    generatedAgreement?: { text: string; templateVersion: string; documentVersion: number };
  } | undefined;
  async function downloadEvidence(documentId: string) {
    try {
      const result = await requestCreatorDocumentDownload({ data: { documentId } });
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Secure evidence download failed");
    }
  }
  const decision = useMutation({
    mutationFn: (input: { decision: "APPROVE" | "REQUEST_CORRECTIONS" | "REJECT" }) =>
      decideOwnerLegalPackage({ data: { packageId: selected!, decision: input.decision, reason } }),
    onSuccess: async (result) => {
      setNotice(`Legal decision recorded: ${result.status}. This does not change canonical ownership or grant rights.`);
      setSelected(null);
      setReason("");
      await client.invalidateQueries({ queryKey: ["owner-legal-review-queue"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Legal decision failed"),
  });
  if (queue.isPending) return <p>Loading confidential Legal queue…</p>;
  if (queue.isError) return <p role="alert" className="text-sm text-red-500">Legal queue unavailable: {queue.error.message}</p>;
  const packages = queue.data?.packages ?? [];
  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-2xl font-semibold">Pending ownership packages</h2>
        <p className="mt-1 text-sm text-muted">Independent Legal decision only. Super Admin intake, canonical owner reassignment, rights grants, QC, licensing and publication remain separate.</p>
        {notice ? <p role="status" className="mt-3 text-sm">{notice}</p> : null}
      </section>
      {packages.length === 0 ? <p className="rounded-xl border border-line p-5 text-sm text-muted">No packages are currently pending Legal review.</p> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(280px,.75fr)_minmax(0,1.25fr)]">
          <div className="space-y-2">
            {packages.map((item) => (
              <button key={item.package_id} type="button" onClick={() => { setSelected(item.package_id); setNotice(""); }}
                className={`w-full rounded-xl border p-4 text-left ${selected === item.package_id ? "border-fg bg-elevated" : "border-line bg-surface"}`}>
                <span className="block font-semibold">{item.title_name}</span>
                <span className="mt-1 block text-sm text-muted">{item.claimant_name} · {item.claimant_email}</span>
                <span className="mt-1 block text-xs text-muted">Package v{item.package_version} · {new Date(item.submitted_at).toLocaleString()}</span>
                <span className="mt-1 block break-all text-xs text-muted">SHA-256: {item.package_sha256}</span>
              </button>
            ))}
          </div>
          <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
            {!selected ? <p className="text-sm text-muted">Select a package to inspect its complete legal declaration and signature record.</p> :
              detail.isPending ? <p>Loading legal package…</p> :
              detail.isError ? <p role="alert" className="text-sm text-red-500">{detail.error.message}</p> :
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-xl font-semibold">Package v{detail.data.package.package_version}</h3>
                  <span className="text-xs text-muted">Digest verified at submission: {detail.data.package.package_sha256}</span>
                </div>
                {snapshot?.generatedAgreement ? (
                  <details open className="rounded-lg border border-line p-3">
                    <summary className="cursor-pointer text-sm font-semibold">Generated agreement · {snapshot.generatedAgreement.templateVersion} · v{snapshot.generatedAgreement.documentVersion}</summary>
                    <pre className="mt-3 whitespace-pre-wrap text-xs">{snapshot.generatedAgreement.text}</pre>
                  </details>
                ) : null}
                <div className="space-y-2 rounded-lg border border-line p-3">
                  <h4 className="text-sm font-semibold">Linked legal evidence</h4>
                  {(snapshot?.evidence ?? []).length ? (snapshot?.evidence ?? []).map((item) => (
                    <div key={item.documentId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>{item.fileName} · {item.evidenceType}</span>
                      <button type="button" onClick={() => void downloadEvidence(item.documentId)} className="font-semibold text-accent hover:underline">Secure download</button>
                    </div>
                  )) : <p className="text-xs text-muted">No linked evidence was captured in this package version.</p>}
                </div>
                <details className="rounded-lg border border-line p-3">
                  <summary className="cursor-pointer text-sm font-semibold">Full immutable package snapshot</summary>
                  <pre className="mt-3 max-h-[520px] overflow-auto rounded-lg bg-elevated p-3 text-xs">{JSON.stringify(detail.data.package.package_snapshot, null, 2)}</pre>
                </details>
                <label className="grid gap-1 text-sm"><span>Decision reason (required for corrections or rejection)</span><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-lg border border-line bg-elevated p-2" /></label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={decision.isPending} onClick={() => decision.mutate({ decision: "APPROVE" })} className="rounded-lg bg-fg px-4 py-2 text-sm text-bg">Approve legal evidence</button>
                  <button type="button" disabled={decision.isPending || reason.trim().length < 5} onClick={() => decision.mutate({ decision: "REQUEST_CORRECTIONS" })} className="rounded-lg border border-line px-4 py-2 text-sm">Request corrections</button>
                  <button type="button" disabled={decision.isPending || reason.trim().length < 5} onClick={() => decision.mutate({ decision: "REJECT" })} className="rounded-lg border border-line px-4 py-2 text-sm">Reject claim evidence</button>
                </div>
              </>
            }
          </section>
        </div>
      )}
    </div>
  );
}

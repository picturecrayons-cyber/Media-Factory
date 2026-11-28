import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  confirmTitleLegalEvidenceUpload,
  downloadTitleLegalEvidence,
  listTitleLegalEvidence,
  requestTitleLegalEvidenceUpload,
  reviewTitleLegalEvidence,
} from "@/lib/bridge/title-legal-evidence";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";

const TYPES = [
  ["DISTRIBUTION_AGREEMENT", "Signed distribution / OTT agreement"],
  ["CHAIN_OF_TITLE", "Chain of title"],
  ["AUTHORIZATION_LETTER", "Authorization letter"],
  ["RIGHTS_AGREEMENT", "Rights agreement"],
  ["OTHER", "Other supporting document"],
] as const;

export function TitleLegalDocuments({ title, actor, mode = "documents" }: { title: BridgeTitle; actor: BridgeActor; mode?: "documents" | "legal" }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<(typeof TYPES)[number][0]>("DISTRIBUTION_AGREEMENT");
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const legalReviewer = actor.internalRole === "legal_reviewer";
  const canUpload = mode === "documents" && (!actor.internalRole || actor.internalRole === "super_admin" || legalReviewer);
  const evidence = useQuery({
    queryKey: ["title-legal-evidence", title.id, actor.userId, actor.internalRole],
    queryFn: () => listTitleLegalEvidence({ data: { titleId: title.id } }),
  });
  const refresh = async () => qc.invalidateQueries({ queryKey: ["title-legal-evidence", title.id] });
  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a PDF, JPG or PNG document.");
      const requested = await requestTitleLegalEvidenceUpload({ data: {
        titleId: title.id, evidenceType: kind, fileName: file.name,
        contentType: file.type as "application/pdf" | "image/jpeg" | "image/png", byteSize: file.size,
      }});
      const response = await fetch(requested.uploadUrl, { method: "PUT", headers: requested.requiredHeader, body: file });
      if (!response.ok) throw new Error(`Private document upload failed (${response.status}).`);
      await confirmTitleLegalEvidenceUpload({ data: { titleId: title.id, evidenceId: requested.evidenceId } });
    },
    onSuccess: async () => { setFile(null); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Upload failed."),
  });
  const review = useMutation({
    mutationFn: (args: { evidenceId: string; decision: "ACCEPT" | "REJECT" }) =>
      reviewTitleLegalEvidence({ data: { titleId: title.id, ...args, note } }),
    onSuccess: async () => { setNote(""); setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Review failed."),
  });
  async function download(evidenceId: string) {
    try {
      const result = await downloadTitleLegalEvidence({ data: { titleId: title.id, evidenceId } });
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (e) { setError(e instanceof Error ? e.message : "Download failed."); }
  }
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <h2 className="font-display text-xl font-semibold">Private legal documents</h2>
        <p className="mt-1 text-sm text-muted">Documents are stored in a private OCI location. They are not included in buyer listings, media assets or Loop delivery packages. Upload verification does not mean legal approval.</p>
      </div>
      {canUpload && ["DRAFT","UPLOADING","PREPARING","RIGHTS_REVIEW"].includes(title.status) ? (
        <div className="grid gap-3 rounded-xl border border-line p-4 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Document type
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="h-10 rounded-lg border border-line bg-elevated px-3">
              {TYPES.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">PDF, JPG or PNG (max 40 MB)
            <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
          </label>
          <button type="button" disabled={!file || upload.isPending} onClick={() => upload.mutate()} className="rounded-lg bg-fg px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50 sm:col-span-2">
            {upload.isPending ? "Uploading and verifying…" : "Upload private evidence"}
          </button>
        </div>
      ) : null}
      {evidence.isPending ? <p className="text-sm text-muted">Loading private evidence…</p> : null}
      {evidence.isError ? <p role="alert" className="text-sm text-red-600">Evidence unavailable: {evidence.error.message}</p> : null}
      {!evidence.isPending && !evidence.isError && (evidence.data?.evidence.length ?? 0) === 0 ? <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">No legal documents uploaded.</p> : null}
      <div className="space-y-3">
        {(evidence.data?.evidence ?? []).map((item) => (
          <article key={item.id} className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="break-all text-sm font-semibold">{item.file_name}</p>
                <p className="mt-1 text-xs text-muted">{item.evidence_type.replaceAll("_"," ")} · {Math.ceil(item.byte_size / 1024)} KB</p>
                <p className="mt-1 text-xs text-muted">Upload: {item.upload_status} · Legal review: {item.review_status}</p>
                {item.review_note ? <p className="mt-1 text-xs text-muted">Reviewer note: {item.review_note}</p> : null}
              </div>
              <button type="button" disabled={item.upload_status !== "VERIFIED"} onClick={() => void download(item.id)} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-50">Open securely</button>
            </div>
            {mode === "legal" && legalReviewer && item.upload_status === "VERIFIED" && item.review_status === "PENDING_REVIEW" ? (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                <label className="grid gap-1 text-xs">Legal review note (minimum 8 characters)
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="rounded-lg border border-line bg-elevated p-2 text-sm" />
                </label>
                <div className="flex gap-2">
                  <button type="button" disabled={review.isPending || note.trim().length < 8} onClick={() => review.mutate({evidenceId:item.id,decision:"ACCEPT"})} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-50">Accept document</button>
                  <button type="button" disabled={review.isPending || note.trim().length < 8} onClick={() => review.mutate({evidenceId:item.id,decision:"REJECT"})} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-50">Reject document</button>
                </div>
              </div>
            ) : null}
          </article>
        ))}
      </div>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
    </section>
  );
}

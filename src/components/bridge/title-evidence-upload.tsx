import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  confirmTitleEvidenceUpload,
  listOwnTitleEvidence,
  requestTitleEvidenceUpload,
} from "@/lib/bridge/title-evidence-intake";

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

function legalStatus(document: { status: string; legalDecision?: string | null }) {
  if (document.legalDecision === "ACCEPTED_AS_EVIDENCE") return "Verified by Bridge Legal";
  if (document.legalDecision === "REJECTED_AS_EVIDENCE") return "Rejected by Bridge Legal";
  if (document.legalDecision === "REQUEST_CHANGES") return "Changes requested by Bridge Legal";
  if (document.status === "VERIFIED") return "Submitted · awaiting Bridge Legal review";
  return "Upload pending";
}

export function TitleEvidenceUpload({ titleId }: { titleId: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const evidence = useQuery({
    queryKey: ["title-owner-evidence", titleId],
    queryFn: () => listOwnTitleEvidence({ data: { titleId } }),
  });

  async function upload(file: File) {
    setError("");
    setMessage("");
    if (!ALLOWED_TYPES.has(file.type)) {
      setError("Choose a PDF, JPG, PNG or WEBP document.");
      return;
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      setError("The document must be between 1 byte and 20 MB.");
      return;
    }

    setBusy(true);
    try {
      const signed = await requestTitleEvidenceUpload({
        data: {
          titleId,
          documentType: "OWNERSHIP_CHAIN_OF_TITLE",
          filename: file.name,
          contentType: file.type as "application/pdf" | "image/jpeg" | "image/png" | "image/webp",
          byteSize: file.size,
        },
      });
      const response = await fetch(signed.url, {
        method: "PUT",
        headers: { "content-type": file.type },
        body: file,
        redirect: "error",
      });
      if (!response.ok) throw new Error(`Secure upload failed (${response.status}). Please retry.`);
      const confirmed = await confirmTitleEvidenceUpload({
        data: { titleId, documentId: signed.documentId },
      });
      setMessage(confirmed.status === "VERIFIED"
        ? "Document submitted securely. Bridge Legal review is pending."
        : "Upload received. Refresh to check its status.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["title-owner-evidence", titleId] }),
        qc.invalidateQueries({ queryKey: ["title-gate-summary", titleId] }),
        qc.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId] }),
      ]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload the document. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Chain-of-title document" className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="font-display text-lg font-semibold">Chain-of-title document</h2>
      <p className="mt-1 text-sm leading-6 text-muted">
        Upload one document proving ownership or your authority to license this film.
        Bridge Legal will review it privately. Uploading does not approve rights or publish the film.
      </p>
      <label className="mt-3 block text-sm font-medium">
        {busy ? "Uploading securely…" : "Choose document"}
        <input
          className="mt-2 block w-full text-sm"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) void upload(file);
            event.currentTarget.value = "";
          }}
        />
      </label>
      <p className="mt-1 text-xs text-muted">PDF, JPG, PNG or WEBP · Maximum 20 MB</p>
      {busy ? <p role="status" className="mt-2 text-sm text-muted">Verifying and securely storing your document…</p> : null}
      {message ? <p role="status" className="mt-2 text-sm text-muted">{message}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-red-500">{error}</p> : null}
      {evidence.isPending ? <p className="mt-3 text-sm text-muted">Checking document status…</p> : null}
      {evidence.isError ? <p role="alert" className="mt-3 text-sm text-red-500">Document status unavailable. Refresh to try again.</p> : null}
      {(evidence.data?.documents ?? []).length ? (
        <div className="mt-4 space-y-2" aria-label="Submitted documents">
          {(evidence.data?.documents ?? []).map((document) => (
            <div key={document.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
              <span className="min-w-0 break-all">{document.fileName}</span>
              <span className="text-muted">{legalStatus(document)}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

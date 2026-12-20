import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  confirmTitleEvidenceUpload,
  listOwnTitleEvidence,
  requestTitleEvidenceUpload,
} from "@/lib/bridge/title-evidence-intake";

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
    setBusy(true);
    setError("");
    setMessage("");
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
      if (!response.ok) throw new Error(`Secure upload failed (${response.status})`);
      const confirmed = await confirmTitleEvidenceUpload({
        data: { titleId, documentId: signed.documentId },
      });
      setMessage(confirmed.status === "VERIFIED"
        ? "Document securely uploaded and linked. Legal review is still required."
        : "Upload received; refresh to check its status.");
      await qc.invalidateQueries({ queryKey: ["title-owner-evidence", titleId] });
      await qc.invalidateQueries({ queryKey: ["title-gate-summary", titleId] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload the document.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Ownership and chain-of-title evidence" className="rounded-2xl border border-line bg-surface p-4">
      <div>
        <h2 className="font-display text-lg font-semibold">Ownership / chain-of-title document</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          Upload the document that shows how the rights to this film belong to you or your Studio.
          Uploading does not approve rights or publish the film. Bridge Legal must review it separately.
        </p>
      </div>
      <label className="mt-3 block text-sm font-medium">
        Select PDF or image (maximum 20 MB)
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
      {busy ? <p role="status" className="mt-2 text-sm text-muted">Uploading and sealing document securely…</p> : null}
      {message ? <p role="status" className="mt-2 text-sm text-muted">{message}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-red-500">{error}</p> : null}
      <div className="mt-4 space-y-2">
        {(evidence.data?.documents ?? []).map((document) => (
          <div key={document.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
            <span className="min-w-0 break-all">{document.fileName}</span>
            <span className="text-muted">{document.status === "VERIFIED" ? "Uploaded · awaiting legal review" : document.status}</span>
          </div>
        ))}
        {evidence.isError ? <p className="text-sm text-red-500">Evidence list unavailable: {evidence.error.message}</p> : null}
      </div>
    </section>
  );
}

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  listLinkedLegalDocuments,
  submitLegalEvidenceDecision,
} from "@/lib/bridge/production-document-review";
import { ProductionDocumentReview } from "@/components/bridge/production-document-review";

function EvidenceDecision({
  titleId,
  sourceKind,
  documentId,
  enabled,
}: {
  titleId: string;
  sourceKind: "creator_document" | "production_asset";
  documentId: string;
  enabled: boolean;
}) {
  const [decision, setDecision] = useState<"ACCEPTED_AS_EVIDENCE" | "REQUEST_CHANGES" | "REJECTED_AS_EVIDENCE">("ACCEPTED_AS_EVIDENCE");
  const [reason, setReason] = useState("");
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => submitLegalEvidenceDecision({
      data: { titleId, sourceKind, documentId, decision, reason },
    }),
    onSuccess: () => {
      setReason("");
      void client.invalidateQueries({ queryKey: ["legal-evidence-decisions", titleId] });
    },
  });
  if (!enabled) return null;
  return (
    <form
      className="mt-3 grid gap-2 rounded-lg border border-line bg-surface p-3"
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate();
      }}
    >
      <p className="text-xs font-semibold">Independent Legal Reviewer decision</p>
      <p className="text-xs text-muted">
        This records a decision about this document only. It does not approve title rights, a grant, a license or Loop publication.
      </p>
      <select
        aria-label="Evidence decision"
        value={decision}
        onChange={(event) => setDecision(event.target.value as typeof decision)}
        className="h-10 rounded-lg border border-line-strong bg-elevated px-3 text-sm"
      >
        <option value="ACCEPTED_AS_EVIDENCE">Accept as supporting evidence</option>
        <option value="REQUEST_CHANGES">Request corrected / additional evidence</option>
        <option value="REJECTED_AS_EVIDENCE">Reject as supporting evidence</option>
      </select>
      <textarea
        aria-label="Reviewer reason"
        required
        minLength={8}
        maxLength={2000}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Record the evidence assessment and reason (8–2000 characters)"
        className="min-h-20 rounded-lg border border-line-strong bg-elevated p-3 text-sm"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={mutation.isPending || reason.trim().length < 8}
          className="rounded-full bg-fg px-4 py-2 text-xs font-semibold text-bg disabled:opacity-50"
        >
          {mutation.isPending ? "Recording decision…" : "Record evidence decision"}
        </button>
        {mutation.isSuccess ? <span className="text-xs text-muted">Decision recorded; title and rights status unchanged.</span> : null}
        {mutation.isError ? <span role="alert" className="text-xs text-red-600">{mutation.error instanceof Error ? mutation.error.message : "Decision could not be recorded"}</span> : null}
      </div>
    </form>
  );
}

export function LinkedLegalDocumentsReview({
  titleId,
  allowed,
  canDecide,
}: {
  titleId: string;
  allowed: boolean;
  canDecide: boolean;
}) {
  const query = useQuery({
    queryKey: ["linked-legal-documents", titleId],
    queryFn: () => listLinkedLegalDocuments({ data: { titleId } }),
    enabled: allowed,
  });

  if (!allowed) return null;

  return (
    <section className="mt-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Legal evidence inventory</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Title-linked and Production-register documents</h2>
        <p className="mt-1 text-sm text-muted">
          Inventory includes canonical title-document links and registered Production document assets. Registration or storage verification is not legal approval.
        </p>
      </div>
      {query.isPending ? <p className="mt-4 text-sm text-muted">Loading evidence inventory…</p> : null}
      {query.isError ? (
        <p role="alert" className="mt-4 text-sm text-red-600">
          {query.error instanceof Error ? query.error.message : "Could not load the evidence inventory"}
        </p>
      ) : null}
      {query.data?.documents.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
          No title-linked or Production-register document records were found.
        </p>
      ) : null}
      {query.data?.documents.map((document) => (
        <article key={`${document.sourceKind}:${document.id}`} className="mt-3 rounded-xl border border-line bg-elevated/30 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-all text-sm font-medium">{document.fileName}</p>
              <p className="mt-1 text-xs text-muted">
                {document.sourceKind.replaceAll("_", " ")} · {document.evidenceType?.replaceAll("_", " ") ?? document.documentType.replaceAll("_", " ")} · {document.contentType ?? "content type unknown"} · {(document.byteSize / (1024 * 1024)).toFixed(2)} MB
              </p>
              <p className="mt-1 text-xs text-muted">
                Record: {document.status} · Storage: {document.storageState}
                {document.verifiedAt ? ` · Verified ${new Date(document.verifiedAt).toLocaleDateString()}` : ""}
              </p>
            </div>
          </div>
          {document.reviewablePdf ? (
            <>
              <ProductionDocumentReview
                titleId={titleId}
                creatorDocumentId={document.sourceKind === "creator_document" ? document.id : undefined}
                productionAssetId={document.sourceKind === "production_asset" ? document.id : undefined}
                allowed={allowed}
              />
              <EvidenceDecision
                titleId={titleId}
                sourceKind={document.sourceKind}
                documentId={document.id}
                enabled={canDecide}
              />
            </>
          ) : (
            <p className="mt-2 text-xs text-muted">Not available for PDF review. Preserve as inventory evidence; do not infer legal clearance.</p>
          )}
        </article>
      ))}
    </section>
  );
}

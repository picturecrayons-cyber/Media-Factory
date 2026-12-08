import { useQuery } from "@tanstack/react-query";
import { listLinkedLegalDocuments } from "@/lib/bridge/production-document-review";
import { ProductionDocumentReview } from "@/components/bridge/production-document-review";

export function LinkedLegalDocumentsReview({
  titleId,
  allowed,
}: {
  titleId: string;
  allowed: boolean;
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
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Legal evidence</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Title-linked private documents</h2>
        <p className="mt-1 text-sm text-muted">
          Verified ownership and rights documents linked to this title. Only authorized internal Legal reviewers can open them.
        </p>
      </div>
      {query.isPending ? <p className="mt-4 text-sm text-muted">Loading linked legal documents…</p> : null}
      {query.isError ? (
        <p role="alert" className="mt-4 text-sm text-red-600">
          {query.error instanceof Error ? query.error.message : "Could not load linked legal documents"}
        </p>
      ) : null}
      {query.data?.documents.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
          No verified title-linked PDF documents are available for review.
        </p>
      ) : null}
      {query.data?.documents.map((document) => (
        <article key={document.id} className="mt-3 rounded-xl border border-line bg-elevated/30 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-all text-sm font-medium">{document.fileName}</p>
              <p className="mt-1 text-xs text-muted">
                {document.evidenceType.replaceAll("_", " ")} · {document.documentType.replaceAll("_", " ")} · {(document.byteSize / (1024 * 1024)).toFixed(2)} MB · Verified
              </p>
            </div>
          </div>
          <ProductionDocumentReview
            titleId={titleId}
            creatorDocumentId={document.id}
            allowed={allowed}
          />
        </article>
      ))}
    </section>
  );
}

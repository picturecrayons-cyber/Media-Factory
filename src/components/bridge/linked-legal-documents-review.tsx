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
            <ProductionDocumentReview
              titleId={titleId}
              creatorDocumentId={document.sourceKind === "creator_document" ? document.id : undefined}
              productionAssetId={document.sourceKind === "production_asset" ? document.id : undefined}
              allowed={allowed}
            />
          ) : (
            <p className="mt-2 text-xs text-muted">Not available for PDF review. Preserve as inventory evidence; do not infer legal clearance.</p>
          )}
        </article>
      ))}
    </section>
  );
}

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { requestProductionDocumentReview } from "@/lib/bridge/production-document-review";

export function ProductionDocumentReview({
  titleId,
  productionAssetId,
  creatorDocumentId,
  allowed,
}: {
  titleId: string;
  productionAssetId?: string;
  creatorDocumentId?: string;
  allowed: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [extractedText, setExtractedText] = useState<string | null>(null);
  const [extractionNote, setExtractionNote] = useState<string | null>(null);
  const [extractionStatus, setExtractionStatus] = useState<string | null>(null);
  const review = useMutation({
    mutationFn: () => requestProductionDocumentReview({ data: creatorDocumentId ? { titleId, creatorDocumentId } : { titleId, productionAssetId: productionAssetId! } }),
    onSuccess: (result) => {
      setUrl(result.url);
      setExtractedText(result.extractedText);
      setExtractionNote(result.extractionNote);
      setExtractionStatus(result.extractionStatus);
    },
  });
  if (!allowed) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={review.isPending}
        onClick={() => { setUrl(null); setExtractedText(null); setExtractionNote(null); setExtractionStatus(null); review.mutate(); }}
        className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
      >
        {review.isPending ? "Verifying document…" : "Prepare secure review"}
      </button>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline">
          Open private PDF
        </a>
      ) : null}
      {extractionStatus ? (
        <section className="w-full rounded-lg border border-line p-3" aria-live="polite">
          <p className="text-xs font-semibold">Backend document extraction: {extractionStatus}</p>
          <p className="mt-1 text-xs text-muted-foreground">{extractionNote}</p>
          {extractedText ? (
            <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{extractedText}</pre>
          ) : null}
        </section>
      ) : null}
      {review.isError ? (
        <p role="alert" className="w-full text-xs text-red-600">
          {review.error instanceof Error ? review.error.message : "Document could not be opened"}
        </p>
      ) : null}
    </div>
  );
}

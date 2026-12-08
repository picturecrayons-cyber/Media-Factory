import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { requestProductionDocumentReview } from "@/lib/bridge/production-document-review";

export function ProductionDocumentReview({
  titleId,
  productionAssetId,
  allowed,
}: {
  titleId: string;
  productionAssetId: string;
  allowed: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const review = useMutation({
    mutationFn: () => requestProductionDocumentReview({ data: { titleId, productionAssetId } }),
    onSuccess: (result) => setUrl(result.url),
  });
  if (!allowed) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={review.isPending}
        onClick={() => { setUrl(null); review.mutate(); }}
        className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
      >
        {review.isPending ? "Verifying document…" : "Prepare secure review"}
      </button>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline">
          Open private PDF
        </a>
      ) : null}
      {review.isError ? (
        <p role="alert" className="w-full text-xs text-red-600">
          {review.error instanceof Error ? review.error.message : "Document could not be opened"}
        </p>
      ) : null}
    </div>
  );
}

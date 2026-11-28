export type CatalogueRecordClassification = {
  record_classification?: string | null;
  submission_type?: string | null;
  external_ids?: Record<string, unknown> | null;
};

/**
 * Only explicitly reviewed production records may enter a customer-facing
 * finished-film catalogue. Missing classification is deliberately fail-closed.
 */
export function isFinishedFilmCatalogueRecord(record: CatalogueRecordClassification): boolean {
  const classification =
    (typeof record.external_ids?.record_classification === "string"
      ? record.external_ids.record_classification
      : null) ?? record.record_classification;

  return classification === "PRODUCTION" &&
    record.submission_type !== "story_concept" &&
    record.external_ids?.test_only !== true &&
    record.external_ids?.test_only !== "true";
}

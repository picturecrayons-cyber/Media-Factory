export type CatalogueRecordClassification = {
  record_classification?: string | null;
  submission_type?: string | null;
  external_ids?: Record<string, unknown> | null;
};

/** Records shown in a customer-facing Finished Film catalogue. */
export function isFinishedFilmCatalogueRecord(record: CatalogueRecordClassification): boolean {
  return record.record_classification !== "TEST" &&
    record.submission_type !== "story_concept" &&
    record.external_ids?.test_only !== true &&
    record.external_ids?.test_only !== "true";
}

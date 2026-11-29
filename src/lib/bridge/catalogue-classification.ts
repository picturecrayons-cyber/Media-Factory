export type FinishedFilmRecord = {
  id: string;
  submission_type?: string | null;
};

/** A Studio/Creator title card must be a genuine finished-film submission. */
export function isFinishedFilmCatalogueRecord(
  record: FinishedFilmRecord,
  conceptTitleIds: ReadonlySet<string>,
  conceptIndexAvailable = true,
): boolean {
  // If the concept index cannot be checked, never expose a possibly misclassified
  // concept in the finished-film catalogue.
  return conceptIndexAvailable && record.submission_type === "finished_film" && !conceptTitleIds.has(record.id);
}

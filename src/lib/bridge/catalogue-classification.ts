export type FinishedFilmRecord = {
  id: string;
  submission_type?: string | null;
};

/** A Studio/Creator title card must be a genuine finished-film submission. */
export function isFinishedFilmCatalogueRecord(
  record: FinishedFilmRecord,
  conceptTitleIds: ReadonlySet<string>,
): boolean {
  return record.submission_type === "finished_film" && !conceptTitleIds.has(record.id);
}

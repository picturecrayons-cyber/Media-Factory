export type TitleWorkspaceFilter = {
  submissionType?: string;
  hideTestRecords?: boolean;
  query?: string;
};

export function matchesTitleWorkspaceFilters(
  title: {
    name: string;
    language: string;
    year: number | null;
    submissionType?: string | null;
    recordClassification?: string | null;
  },
  filters: TitleWorkspaceFilter,
): boolean {
  if (filters.submissionType && title.submissionType !== filters.submissionType) return false;
  if (filters.hideTestRecords && title.recordClassification === "TEST") return false;
  const needle = filters.query?.trim().toLowerCase();
  if (!needle) return true;
  return (title.name + " " + title.language + " " + (title.year ?? "")).toLowerCase().includes(needle);
}

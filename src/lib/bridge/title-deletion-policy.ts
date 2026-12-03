export const DRAFT_ARCHIVE_CONFIRMATION_MESSAGE = "Type the exact title name to archive this draft.";

export function assertDraftArchiveAllowed(input: {
  status: string;
  archivedAt?: string | null;
  titleName: string;
  confirmation: string;
}): void {
  if (input.status !== "DRAFT") {
    throw new Error("Only titles in DRAFT status can be deleted from the workspace.");
  }
  if (input.archivedAt) {
    throw new Error("This draft has already been archived.");
  }
  if (input.confirmation.trim() !== input.titleName) {
    throw new Error(DRAFT_ARCHIVE_CONFIRMATION_MESSAGE);
  }
}

export function assertNoArchiveDependencies(blockers: string[]): void {
  if (blockers.length > 0) {
    throw new Error(`This draft has protected linked records and cannot be deleted: ${blockers.join(", ")}`);
  }
}

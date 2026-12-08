export const PRESERVED_DRAFT_ARCHIVE_DEPENDENCIES = new Set([
  "public.bridge_legal_cases.title_id",
  "public.bridge_rights_grants.title_id",
  "public.bridge_title_submission_intake.title_id",
]);

export type DraftArchiveSnapshot = {
  status: string;
  archivedAt: string | null;
  mergedIntoTitleId: string | null;
  posterKey: string | null;
  masterKey: string | null;
  blockers: string[];
  legalCaseStatuses: string[];
  rightsGrantStatuses: string[];
};

export function assertSafeDraftArchive(snapshot: DraftArchiveSnapshot): void {
  if (snapshot.archivedAt) throw new Error("This title is already archived");
  if (snapshot.status !== "DRAFT") throw new Error("Only DRAFT titles can be archived");
  if (snapshot.mergedIntoTitleId) throw new Error("Merged title records cannot be archived here");
  if (snapshot.posterKey || snapshot.masterKey) {
    throw new Error("Remove or reconcile stored master/poster assets before archiving");
  }
  const unexpected = snapshot.blockers.filter(
    (blocker) => !PRESERVED_DRAFT_ARCHIVE_DEPENDENCIES.has(blocker),
  );
  if (unexpected.length) {
    throw new Error(`Archive blocked by linked records: ${unexpected.join(", ")}`);
  }
  if (snapshot.legalCaseStatuses.some((status) => status !== "PENDING")) {
    throw new Error("A reviewed or active Legal Case must be resolved before archival");
  }
  if (snapshot.rightsGrantStatuses.some((status) => status !== "DRAFT")) {
    throw new Error("A non-draft rights grant must be resolved before archival");
  }
}

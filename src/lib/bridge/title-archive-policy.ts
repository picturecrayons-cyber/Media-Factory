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

function assertNoLinkedDependencies(snapshot: DraftArchiveSnapshot): void {
  if (snapshot.blockers.length > 0) {
    throw new Error(`Archive blocked by linked records: ${snapshot.blockers.join(", ")}`);
  }
  if (snapshot.legalCaseStatuses.length > 0) {
    throw new Error("Any linked Legal Case blocks archival or restoration");
  }
  if (snapshot.rightsGrantStatuses.length > 0) {
    throw new Error("Any linked rights grant blocks archival or restoration");
  }
}

function assertDraftHasNoMediaOrMerge(snapshot: DraftArchiveSnapshot): void {
  if (snapshot.status !== "DRAFT") throw new Error("Only DRAFT titles can be archived or restored");
  if (snapshot.mergedIntoTitleId) throw new Error("Merged title records cannot be archived or restored here");
  if (snapshot.posterKey || snapshot.masterKey) {
    throw new Error("Stored master/poster assets block archival or restoration");
  }
  assertNoLinkedDependencies(snapshot);
}

export function assertSafeDraftArchive(snapshot: DraftArchiveSnapshot): void {
  if (snapshot.archivedAt) throw new Error("This title is already archived");
  assertDraftHasNoMediaOrMerge(snapshot);
}

export function assertSafeDraftRestore(snapshot: DraftArchiveSnapshot): void {
  if (!snapshot.archivedAt) throw new Error("This title is not archived");
  assertDraftHasNoMediaOrMerge(snapshot);
}

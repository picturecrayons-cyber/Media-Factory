// Title library reconciliation summary (Abijith, 2026-12-20 audit: 26
// library titles vs 3 active CMS masters). Display-only: counts derive
// from the exact rows the library received, so the header can never
// claim "no test titles / no duplicates" while archived or duplicate
// rows are merely hidden. Workflow status (e.g. LICENSING_READY) is
// progress, not publication or playback certification.
import { dedupeTitles } from "./clutter-cleanup.ts";
import { isObviousTestTitle } from "./test-title.ts";

export type LibraryTitle = {
  id: string;
  name: string;
  language?: string | null;
  year?: number | null;
  status?: string;
  archivedAt?: string | null;
  ownerUserId?: string;
  contentType?: string;
  posterAssetId?: string | null;
};

export type TitleLibrarySummary = {
  total: number;
  archivedHidden: number;
  byStatus: Array<{ status: string; count: number }>;
  draftOrPreparing: number;
  inReview: number;
  licensingWorkflow: number;
  testTitles: number;
  missingPoster: number;
  duplicateRows: number;
};

const STATUS_ORDER = [
  "DRAFT", "UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW",
  "LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED",
];

export function summarizeTitleLibrary(titles: readonly LibraryTitle[]): TitleLibrarySummary {
  const visible = titles.filter((t) => !t.archivedAt);
  const counts = new Map<string, number>();
  for (const t of visible) counts.set(t.status ?? "UNKNOWN", (counts.get(t.status ?? "UNKNOWN") ?? 0) + 1);
  const byStatus = [...counts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) =>
      (STATUS_ORDER.indexOf(a.status) === -1 ? 99 : STATUS_ORDER.indexOf(a.status)) -
      (STATUS_ORDER.indexOf(b.status) === -1 ? 99 : STATUS_ORDER.indexOf(b.status)));
  const countOf = (...statuses: string[]) => statuses.reduce((n, s) => n + (counts.get(s) ?? 0), 0);
  return {
    total: visible.length,
    archivedHidden: titles.length - visible.length,
    byStatus,
    draftOrPreparing: countOf("DRAFT", "UPLOADING", "PREPARING"),
    inReview: countOf("QC_REVIEW", "RIGHTS_REVIEW"),
    licensingWorkflow: countOf("LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"),
    testTitles: visible.filter((t) => isObviousTestTitle(t.name)).length,
    missingPoster: visible.filter((t) => !t.posterAssetId).length,
    duplicateRows: dedupeTitles([...visible]).items.reduce((n, t) => n + t.duplicateCount, 0),
  };
}

export function titleLibrarySummaryLine(summary: TitleLibrarySummary): string {
  const parts = [`${summary.total} title${summary.total === 1 ? "" : "s"} in library`];
  if (summary.licensingWorkflow) parts.push(`${summary.licensingWorkflow} licensing workflow`);
  if (summary.inReview) parts.push(`${summary.inReview} in review`);
  if (summary.draftOrPreparing) parts.push(`${summary.draftOrPreparing} draft/preparing`);
  if (summary.missingPoster) parts.push(`${summary.missingPoster} missing poster`);
  if (summary.testTitles) parts.push(`${summary.testTitles} test`);
  if (summary.duplicateRows) parts.push(`${summary.duplicateRows} possible duplicate row${summary.duplicateRows === 1 ? "" : "s"}`);
  if (summary.archivedHidden) parts.push(`${summary.archivedHidden} archived hidden`);
  return parts.join(" · ");
}

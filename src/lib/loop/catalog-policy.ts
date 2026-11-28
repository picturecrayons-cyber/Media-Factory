export type PublicLoopCatalogEntry = {
  authorization_status: string;
  approved_at: string | Date | null;
  revoked_at: string | Date | null;
  window_start: string | Date | null;
  window_end: string | Date | null;
  status: string;
  listed: boolean;
  published: boolean;
};

export function isPublicLoopCatalogEntryEligible(row: PublicLoopCatalogEntry, now = Date.now()) {
  const start = row.window_start ? new Date(row.window_start).getTime() : Number.NaN;
  const end = row.window_end ? new Date(row.window_end).getTime() : Number.NaN;
  const approvedAt = row.approved_at ? new Date(row.approved_at).getTime() : Number.NaN;
  return row.authorization_status.toLowerCase() === "authorized" &&
    Number.isFinite(approvedAt) &&
    row.revoked_at === null &&
    Number.isFinite(start) && Number.isFinite(end) &&
    start <= now && end > now &&
    row.listed === true && row.published === true &&
    ["approved", "published"].includes(row.status.toLowerCase());
}

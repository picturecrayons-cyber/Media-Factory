// Display-only clutter cleanup (Abijith, 2026-12-19: "unwanted
// karyangal kalayande"). Nothing here deletes or mutates records:
// duplicates are hidden from view, counted, and remain in storage /
// audit history. Archiving test titles stays the existing reversible
// Super Admin flow.

export type DedupeResult<T> = {
  items: Array<T & { duplicateCount: number; duplicateIds: string[] }>;
  hiddenDuplicates: number;
};

function groupBy<T>(
  items: T[],
  keyOf: (item: T) => string,
  prefer?: (candidate: T, current: T) => boolean,
): DedupeResult<T> {
  // Group order follows first appearance — dedupe never reorders lists.
  const groups = new Map<string, { item: T; count: number; ids: string[] }>();
  for (const item of items) {
    const key = keyOf(item);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.ids.push((item as { id: string }).id);
      if (prefer?.(item, existing.item)) existing.item = item;
    } else groups.set(key, { item, count: 1, ids: [(item as { id: string }).id] });
  }
  const deduped = [...groups.values()].map(({ item, count, ids }) => ({
    ...item,
    duplicateCount: count - 1,
    duplicateIds: ids,
  }));
  return { items: deduped, hiddenDuplicates: items.length - deduped.length };
}

export type ClutterAsset = {
  id: string;
  kind: string;
  key?: string | null;
  checksum?: string | null;
  contentType?: string | null;
  byteSize?: number | null;
  verified?: boolean;
};

// Same master uploaded/registered repeatedly shows once. Identity, in
// order: storage key, checksum, then kind + exact byte size + type
// (the Jananam master appeared 3x at the identical size).
export function dedupeAssets<T extends ClutterAsset>(assets: T[]): DedupeResult<T> {
  return groupBy(assets, (asset) => {
    if (asset.key) return `key:${asset.key}`;
    if (asset.checksum) return `sum:${asset.kind}:${asset.checksum}`;
    if (asset.byteSize) return `size:${asset.kind}:${asset.byteSize}:${asset.contentType ?? ""}`;
    return `id:${asset.id}`;
  });
}

export type ClutterNotification = {
  id: string;
  category: string;
  title: string;
  message: string;
  target_path: string;
  read_at?: string | Date | null;
  actionNeeded?: boolean;
  markable?: boolean;
};

// Identical notification rows (same title/message/target) collapse to
// one; unread/action state wins so nothing needing action is hidden.
export function dedupeNotifications<T extends ClutterNotification>(
  items: T[],
): DedupeResult<T> {
  const sorted = [...items].sort((a, b) => {
    const score = (item: T) => (item.actionNeeded ? 2 : 0) + (item.read_at ? 0 : 1);
    return score(b) - score(a);
  });
  // Internal action-queue rows (markable === false) are distinct work
  // items even when wording matches — never collapse those.
  return groupBy(sorted, (item) =>
    item.markable === false
      ? `queue:${item.id}`
      : `${item.category}|${item.title}|${item.message}|${item.target_path}`,
  );
}

export type ClutterTitle = {
  id: string;
  name: string;
  language?: string | null;
  year?: number | null;
  status?: string;
  archivedAt?: string | null;
  ownerUserId?: string;
  contentType?: string;
};

// Lifecycle progress: higher = further along, kept over duplicates.
const TITLE_RANK: Record<string, number> = {
  DRAFT: 0,
  UPLOADING: 1,
  PREPARING: 2,
  QC_REVIEW: 3,
  RIGHTS_REVIEW: 4,
  LICENSING_READY: 5,
  LIVE_FOR_BUYERS: 6,
  IN_NEGOTIATION: 7,
  LICENSED: 8,
  DELIVERED: 9,
};

// Duplicate catalogue rows (same normalized name + language + year)
// show once, keeping the furthest-along record. Archived rows never
// resurface through dedupe.
export function dedupeTitles<T extends ClutterTitle>(titles: T[]): DedupeResult<T> {
  const live = titles.filter((title) => !title.archivedAt);
  const result = groupBy(
    live,
    (title) =>
      `${title.name.trim().toLowerCase().replace(/\s+/g, " ")}|${(title.language ?? "").toLowerCase()}|${title.year ?? ""}|${title.ownerUserId ?? ""}|${(title.contentType ?? "").toLowerCase()}`,
    (candidate, current) =>
      (TITLE_RANK[candidate.status ?? ""] ?? -1) > (TITLE_RANK[current.status ?? ""] ?? -1),
  );
  return {
    items: result.items,
    hiddenDuplicates: titles.length - result.items.length,
  };
}

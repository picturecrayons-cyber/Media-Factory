// Duplicate master storage cleanup (Abijith, 2026-12-19: "duplicate
// master storage-il ninnu kalayu"). Safety rules, in order:
//  1. One verified master is always kept — the one the title references
//     (bridge_titles.master_key), else the earliest verified record.
//  2. A duplicate is eligible ONLY on exact identity: same title, same
//     kind, same byte size in the database AND in storage (HEAD), and
//     the same recorded SHA-256 as the kept master. An OCI ETag alone
//     (multipart uploads) is never proof. Size alone is
//     never enough — two different cuts can share a size.
//  3. Referenced, held (legal/commercial), or NO_ARCHIVE/NO_DELETE/
//     PRESERVATION-policy assets are never eligible.
//  4. Archiving is reversible: the record is marked archived and hidden
//     from asset lists, the storage object is retained, and Restore
//     brings it back. Physical deletion is a separate, later decision.

export type DuplicateMasterAsset = {
  id: string;
  titleId: string;
  titleName: string;
  kind: string;
  key: string;
  contentType: string | null;
  byteSize: number;
  createdAt: string;
  /** True when bridge_titles.master_key points at this asset's key. */
  referencedAsMaster: boolean;
  /** Other live references (migration queue, production register, …). */
  otherReferences: number;
  legalHold: boolean;
  commercialHold: boolean;
  storagePolicy: string;
  archivedAt: string | null;
  /** Storage HEAD result; null when the object could not be verified. */
  headByteSize: number | null;
  headEtag: string | null;
  /** Checksum recorded at upload seal; null when not recorded. */
  dbChecksum: string | null;
};

export type DuplicateMasterCandidate = {
  asset: DuplicateMasterAsset;
  exact: boolean;
  blockers: string[];
};

export type DuplicateMasterGroup = {
  titleId: string;
  titleName: string;
  byteSize: number;
  keep: DuplicateMasterAsset;
  duplicates: DuplicateMasterCandidate[];
  /** Bytes that archiving the exact duplicates would eventually free. */
  reclaimableBytes: number;
};

const PROTECTED_POLICIES = new Set(["NO_ARCHIVE", "NO_DELETE", "PRESERVATION"]);

function blockersFor(
  asset: DuplicateMasterAsset,
  keep: DuplicateMasterAsset,
): string[] {
  const blockers: string[] = [];
  if (asset.referencedAsMaster) blockers.push("title master reference points here");
  if (asset.otherReferences > 0)
    blockers.push(`${asset.otherReferences} other live reference(s)`);
  if (asset.legalHold) blockers.push("legal hold");
  if (asset.commercialHold) blockers.push("commercial hold");
  if (PROTECTED_POLICIES.has(asset.storagePolicy))
    blockers.push(`storage policy ${asset.storagePolicy}`);
  if (asset.byteSize <= 0) blockers.push("byte size missing/zero — size metadata must be reconciled first");
  if (asset.headByteSize == null)
    blockers.push("storage object could not be verified (HEAD)");
  else {
    if (asset.headByteSize !== asset.byteSize)
      blockers.push("storage size differs from database size");
    // OCI multipart ETags are not content hashes: exact identity
    // requires a valid recorded SHA-256 match on both records.
    const sha = (v: string | null) => (v && /^[0-9a-f]{64}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);
    const assetSha = sha(asset.dbChecksum); const keepSha = sha(keep.dbChecksum);
    if (keep.headByteSize !== keep.byteSize)
      blockers.push("kept master could not be verified in storage (HEAD)");
    else if (!assetSha || !keepSha)
      blockers.push("SHA-256 not recorded on both masters — exact duplicate not proven (ETag alone is not proof)");
    else if (assetSha !== keepSha)
      blockers.push("SHA-256 differs from kept master — not an exact duplicate");
  }
  return blockers;
}

/**
 * Plan duplicate-master archival. Pure: callers supply database rows
 * plus storage HEAD results; nothing here mutates anything.
 */
export function planDuplicateMasters(
  assets: DuplicateMasterAsset[],
): DuplicateMasterGroup[] {
  const live = assets.filter(
    (a) => a.kind === "master" && !a.archivedAt,
  );
  const byIdentity = new Map<string, DuplicateMasterAsset[]>();
  for (const asset of live) {
    const key = `${asset.titleId}|${asset.byteSize}|${asset.contentType ?? ""}`;
    const group = byIdentity.get(key);
    if (group) group.push(asset);
    else byIdentity.set(key, [asset]);
  }

  const groups: DuplicateMasterGroup[] = [];
  for (const members of byIdentity.values()) {
    if (members.length < 2) continue;
    const verified = (a: DuplicateMasterAsset) => a.headByteSize === a.byteSize;
    const sorted = [...members].sort((a, b) => {
      if (a.referencedAsMaster !== b.referencedAsMaster)
        return a.referencedAsMaster ? -1 : 1;
      // Without a title reference, keep the earliest VERIFIED master so
      // one unverifiable oldest row cannot block the rest.
      if (!a.referencedAsMaster && verified(a) !== verified(b))
        return verified(a) ? -1 : 1;
      const sha = (x: DuplicateMasterAsset) => Boolean(x.dbChecksum && /^[0-9a-f]{64}$/i.test(x.dbChecksum.trim()));
      if (!a.referencedAsMaster && sha(a) !== sha(b)) return sha(a) ? -1 : 1;
      return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    });
    const keep = sorted[0];
    const duplicates = sorted.slice(1).map((asset) => {
      const blockers = blockersFor(asset, keep);
      return { asset, exact: blockers.length === 0, blockers };
    });
    groups.push({
      titleId: keep.titleId,
      titleName: keep.titleName,
      byteSize: keep.byteSize,
      keep,
      duplicates,
      reclaimableBytes: duplicates
        .filter((d) => d.exact)
        .reduce((sum, d) => sum + d.asset.byteSize, 0),
    });
  }
  return groups.sort(
    (a, b) => b.reclaimableBytes - a.reclaimableBytes || a.titleName.localeCompare(b.titleName),
  );
}

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { canAccessDashboard } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import {
  planDuplicateMasters,
  type DuplicateMasterAsset,
  type DuplicateMasterGroup,
} from "./duplicate-master-cleanup";

// Super Admin duplicate-master storage cleanup. Preview verifies every
// candidate object in storage (HEAD: exact size + ETag/checksum) before
// anything can be archived; archive re-verifies at action time, keeps
// the referenced/earliest master, writes an audit record per asset,
// and is reversible (Restore). The storage object itself is retained
// on archive — physical deletion stays a separate founder decision
// after the archived state has been verified in production.

async function superAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (!canAccessDashboard(actor)) throw new Error("Forbidden");
  return actor;
}

async function migrationApplied(): Promise<boolean> {
  const sql = await getSql();
  const rows = await sql<{ n: number }>`
    select count(*)::int as n from information_schema.columns
    where table_schema = 'public' and table_name = 'bridge_assets'
      and column_name in ('archived_at', 'duplicate_of_asset_id')
  `;
  return Number(rows[0]?.n ?? 0) >= 2;
}

type MasterRow = {
  id: string;
  title_id: string;
  title_name: string;
  s3_key: string;
  content_type: string | null;
  byte_size: number | string;
  created_at: string | Date;
  referenced: boolean;
  legal_hold: boolean;
  commercial_hold: boolean;
  storage_policy: string;
  archived_at: string | Date | null;
  checksum: string | null;
};

async function loadMasters(): Promise<MasterRow[]> {
  const sql = await getSql();
  // to_jsonb guards keep this working before the archive migration and
  // on clean migration replays where optional columns may not exist.
  return sql<MasterRow>`
    select a.id, a.title_id, t.name as title_name, a.s3_key, a.content_type,
      coalesce(a.byte_size,0) as byte_size, a.created_at,
      (t.master_key is not null and t.master_key = a.s3_key) as referenced,
      coalesce((to_jsonb(a)->>'legal_hold')::boolean, false) as legal_hold,
      coalesce((to_jsonb(a)->>'commercial_hold')::boolean, false) as commercial_hold,
      coalesce(to_jsonb(a)->>'storage_policy', 'AUTO_SAFE') as storage_policy,
      (to_jsonb(a)->>'archived_at')::timestamptz as archived_at,
      to_jsonb(a)->>'checksum_sha256' as checksum
    from bridge_assets a
    join bridge_titles t on t.id = a.title_id
    where a.kind = 'master'
    order by a.title_id, a.byte_size, a.created_at
    limit 500
  `;
}

async function referenceCounts(rows: MasterRow[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const sql = await getSql();
  const keys = rows.map((r) => r.s3_key);
  const ids = rows.map((r) => r.id);
  const add = (id: string, n: number) => counts.set(id, (counts.get(id) ?? 0) + n);
  try {
    const queue = await sql<{ target_path: string; n: number }>`
      select target_path, count(*)::int as n from loop_media_migration_queue
      where target_path = any(${keys}) group by target_path
    `;
    for (const row of rows) {
      const hit = queue.find((q) => q.target_path === row.s3_key);
      if (hit) add(row.id, Number(hit.n));
    }
  } catch { /* queue table absent on some replays — no references there */ }
  try {
    const production = await sql<{ source_asset_id: string; n: number }>`
      select tags->>'source_asset_id' as source_asset_id, count(*)::int as n
      from bridge_production_assets
      where tags->>'source_asset_id' = any(${ids})
      group by tags->>'source_asset_id'
    `;
    for (const hit of production) add(hit.source_asset_id, Number(hit.n));
  } catch { /* production register absent on some replays */ }
  return counts;
}

async function buildPlan(): Promise<DuplicateMasterGroup[]> {
  const rows = await loadMasters();
  const refs = await referenceCounts(rows);
  // Only HEAD-verify rows that could be duplicates (same title + size),
  // so a preview never touches every master in storage.
  const sizes = new Map<string, number>();
  for (const row of rows) {
    if (row.archived_at) continue;
    const key = `${row.title_id}|${Number(row.byte_size)}|${row.content_type ?? ""}`;
    sizes.set(key, (sizes.get(key) ?? 0) + 1);
  }
  const { verifyObject } = await import("./oci-object-storage.server");
  const assets: DuplicateMasterAsset[] = [];
  for (const row of rows) {
    const groupKey = `${row.title_id}|${Number(row.byte_size)}|${row.content_type ?? ""}`;
    let headByteSize: number | null = null;
    let headEtag: string | null = null;
    if (!row.archived_at && (sizes.get(groupKey) ?? 0) > 1) {
      try {
        const head = await verifyObject(row.s3_key, row.content_type);
        headByteSize = head.byteSize;
        headEtag = head.etag;
      } catch {
        headByteSize = null;
        headEtag = null;
      }
    }
    assets.push({
      id: row.id,
      titleId: row.title_id,
      titleName: row.title_name,
      kind: "master",
      key: row.s3_key,
      contentType: row.content_type,
      byteSize: Number(row.byte_size),
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      referencedAsMaster: Boolean(row.referenced),
      otherReferences: refs.get(row.id) ?? 0,
      legalHold: Boolean(row.legal_hold),
      commercialHold: Boolean(row.commercial_hold),
      storagePolicy: row.storage_policy,
      archivedAt: row.archived_at
        ? row.archived_at instanceof Date
          ? row.archived_at.toISOString()
          : String(row.archived_at)
        : null,
      headByteSize,
      headEtag,
      dbChecksum: row.checksum ?? null,
    });
  }
  return planDuplicateMasters(assets);
}

function evidence(a: DuplicateMasterAsset) {
  return { id: a.id, referencedAsMaster: a.referencedAsMaster, byteSize: a.byteSize,
    headByteSize: a.headByteSize, sha256: a.dbChecksum, etag: a.headEtag,
    otherReferences: a.otherReferences, storageObject: a.key };
}
function publicGroup(group: DuplicateMasterGroup) {
  return {
    titleId: group.titleId,
    titleName: group.titleName,
    byteSize: group.byteSize,
    reclaimableBytes: group.reclaimableBytes,
    verifiedAt: new Date().toISOString(),
    keep: evidence(group.keep),
    duplicates: group.duplicates.map((d) => ({
      ...evidence(d.asset),
      exact: d.exact,
      blockers: d.blockers,
    })),
  };
}

export const previewDuplicateMasters = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await superAdmin(context.userId);
    const applied = await migrationApplied();
    const groups = await buildPlan();
    const sql = await getSql();
    const archived = applied
      ? await sql<{ id: string; title_name: string; byte_size: number | string; archived_at: string | Date }>`
          select a.id, t.name as title_name, a.byte_size, a.archived_at
          from bridge_assets a join bridge_titles t on t.id = a.title_id
          where a.kind = 'master' and a.archived_at is not null
          order by a.archived_at desc limit 100
        `
      : [];
    return {
      migrationApplied: applied,
      groups: groups.map(publicGroup),
      archived: archived.map((r) => ({
        id: r.id,
        titleName: r.title_name,
        byteSize: Number(r.byte_size),
        archivedAt: r.archived_at instanceof Date ? r.archived_at.toISOString() : String(r.archived_at),
      })),
    };
  });

export const archiveDuplicateMasters = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      titleId: z.string().min(8),
      keepAssetId: z.string().min(8),
      duplicateAssetIds: z.array(z.string().min(8)).min(1).max(20),
      confirm: z.literal(true),
    }),
  )
  .handler(async ({ context, data }) => {
    const actor = await superAdmin(context.userId);
    if (!(await migrationApplied()))
      throw new Error("Apply the Duplicate master archive database update first");
    // Re-verify from scratch at action time — a stale preview can never
    // archive a master whose checksum, size, holds or references changed.
    const groups = await buildPlan();
    const group = groups.find(
      (g) => g.titleId === data.titleId && g.keep.id === data.keepAssetId,
    );
    if (!group) throw new Error("Duplicate group changed — run Check duplicates again");
    const eligible = group.duplicates.filter(
      (d) => d.exact && data.duplicateAssetIds.includes(d.asset.id),
    );
    if (!eligible.length)
      throw new Error("No exact duplicates are eligible — nothing was archived");
    const sql = await getSql();
    const archived: string[] = [];
    for (const dup of eligible) {
      const updated = await sql<{ id: string }>`
        update bridge_assets set
          archived_at = now(),
          archived_by = ${actor.userId},
          archive_reason = 'exact duplicate master (same size + SHA-256 as kept master)',
          duplicate_of_asset_id = ${group.keep.id},
          storage_business_state = 'ABANDONED',
          storage_tier = 'ARCHIVE',
          last_storage_transition_at = now()
        where id = ${dup.asset.id} and kind = 'master' and archived_at is null
        returning id
      `;
      if (!updated[0]) continue;
      archived.push(dup.asset.id);
      await writeAudit({
        actorUserId: actor.userId,
        action: "asset.duplicate_master_archived",
        entityType: "bridge_asset",
        entityId: dup.asset.id,
        metadata: {
          titleId: group.titleId,
          titleName: group.titleName,
          keptAssetId: group.keep.id,
          byteSize: dup.asset.byteSize,
          sha256: dup.asset.dbChecksum, etag: dup.asset.headEtag, otherReferences: dup.asset.otherReferences,
          reversible: true,
          storageObjectRetained: true,
        },
      });
    }
    return {
      archived,
      keptAssetId: group.keep.id,
      reclaimableBytes: eligible.reduce((sum, d) => sum + d.asset.byteSize, 0),
    };
  });

export const restoreArchivedMaster = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ assetId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await superAdmin(context.userId);
    if (!(await migrationApplied()))
      throw new Error("Apply the Duplicate master archive database update first");
    const sql = await getSql();
    const updated = await sql<{ id: string }>`
      update bridge_assets set
        archived_at = null,
        archived_by = null,
        archive_reason = null,
        duplicate_of_asset_id = null,
        storage_business_state = 'ACTIVE',
        storage_tier = 'STANDARD',
        last_storage_transition_at = now()
      where id = ${data.assetId} and kind = 'master' and archived_at is not null
      returning id
    `;
    if (!updated[0]) throw new Error("Archived master not found");
    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.duplicate_master_restored",
      entityType: "bridge_asset",
      entityId: data.assetId,
      metadata: { reversibleArchive: true },
    });
    return { restored: data.assetId };
  });

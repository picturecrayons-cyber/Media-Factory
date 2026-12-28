import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { ASSET_KINDS } from "./types";
import { assertPermission, canOperateOnTitle, canReadTitle, hasStaffPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { persistVerifiedAsset } from "./asset-confirmation";
import { downloadDecision } from "./delivery-policy";
import { uploadUrlLifetimeSeconds } from "./upload-url-lifetime";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_GB } from "./multipart-upload";
import { validateOttIngestFile, type OttIngestKind } from "./ott-ingest-spec";
import {
  REPLACEMENT_ASSET_KINDS,
  REPLACEMENT_KINDS,
  replacementLabels,
  replacementOwnerMessage,
  type ReplacementKind,
} from "./asset-replacement-core";

const UPLOADABLE: ReadonlySet<string> = new Set(["DRAFT", "UPLOADING", "PREPARING"]);

type SqlClient = Awaited<ReturnType<typeof getSql>>;
async function hasAssetDisplayLabelTable(sql: SqlClient): Promise<boolean> {
  const rows = await sql<{ exists: boolean }>`
    select exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'bridge_asset_display_label_events'
    ) as exists
  `;
  return Boolean(rows[0]?.exists);
}

export function defaultAssetDisplayLabel(kind: string): string {
  const labels: Record<string, string> = {
    master: "Master", streaming_copy: "Streaming Copy", poster: "Poster",
    poster_vertical: "Vertical Poster", poster_horizontal: "Horizontal Poster",
    thumbnail: "Thumbnail", subtitle: "Subtitle", screener: "Trailer",
    censor_certificate: "Censor Certificate", technical: "Technical Document",
  };
  return labels[kind] ?? kind.replaceAll("_", " ").replace(/\\b\\w/g, (letter) => letter.toUpperCase());
}


async function hasAssetArchiveColumn(sql: SqlClient): Promise<boolean> {
  const rows = await sql<{ exists: boolean }>`
    select exists(
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'bridge_assets' and column_name = 'archived_at'
    ) as exists`;
  return Boolean(rows[0]?.exists);
}

/**
 * A replacement is pending when Super Admin archived the old asset for a
 * fresh upload and no active verified asset of that kind exists yet.
 * This re-opens upload for that kind only, even in RIGHTS_REVIEW.
 */
async function replacementPendingKinds(sql: SqlClient, titleId: string): Promise<ReplacementKind[]> {
  if (!(await hasAssetArchiveColumn(sql))) return [];
  // Latest replacement request per kind from the audit record. This also
  // covers a kind with no existing asset to archive: the request itself
  // opens the upload slot until a fresh asset arrives after it.
  const requestedAt = new Map<ReplacementKind, Date>();
  const audits = await sql<{ created_at: string | Date; metadata: unknown }>`
    select created_at, metadata from bridge_audit_logs
    where entity_type = 'bridge_title' and entity_id = ${titleId}
      and action = 'asset.replacement_requested'
    order by created_at desc limit 20`.catch(() => []);
  for (const audit of audits) {
    let metadata: { kinds?: unknown } = {};
    try {
      metadata = typeof audit.metadata === "string" ? JSON.parse(audit.metadata) : (audit.metadata as { kinds?: unknown }) ?? {};
    } catch {
      metadata = {};
    }
    const kinds = Array.isArray(metadata.kinds) ? metadata.kinds : [];
    for (const kind of REPLACEMENT_KINDS) {
      if (kinds.includes(kind) && !requestedAt.has(kind)) requestedAt.set(kind, new Date(audit.created_at));
    }
  }
  const pending: ReplacementKind[] = [];
  for (const kind of REPLACEMENT_KINDS) {
    const assetKinds = REPLACEMENT_ASSET_KINDS[kind];
    const since = requestedAt.get(kind) ?? null;
    const rows = await sql<{ archived: number; active: number; fresh: number }>`
      select
        count(*) filter (where archived_at is not null and archive_reason like 'replacement_requested%')::int as archived,
        count(*) filter (where archived_at is null and byte_size > 0)::int as active,
        count(*) filter (where archived_at is null and byte_size > 0 and ${since}::timestamptz is not null and created_at > ${since}::timestamptz)::int as fresh
      from bridge_assets
      where title_id = ${titleId} and kind = any(${[...assetKinds]})`;
    const archived = Number(rows[0]?.archived ?? 0);
    const active = Number(rows[0]?.active ?? 0);
    const fresh = Number(rows[0]?.fresh ?? 0);
    if (since ? fresh === 0 : archived > 0 && active === 0) pending.push(kind);
  }
  return pending;
}

async function uploadAllowedForKind(
  sql: SqlClient,
  title: { id: string; status: string },
  kind: string,
): Promise<boolean> {
  if (UPLOADABLE.has(title.status)) return true;
  // A streaming copy is a playback rendition, not a package change: it may
  // be added/replaced after licensing/publish (Jananam went live with only
  // a ~50 Mbps master and stuck on mobile, 2026-12-20) without reopening
  // master/poster uploads. Permission checks still apply at the caller.
  if (kind === "streaming_copy") return true;
  const pending = await replacementPendingKinds(sql, title.id);
  return pending.some((k) => REPLACEMENT_ASSET_KINDS[k].includes(kind));
}

async function hasLicenseEntitlement(userId: string, titleId: string): Promise<boolean> {
  const sql = await getSql();
  const rows = await sql<{ n: number }>`
    select count(*)::int as n from bridge_entitlements
    where user_id = ${userId} and title_id = ${titleId} and access_type = 'license'
  `;
  return Number(rows[0]?.n ?? 0) > 0;
}

export const requestAssetUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      titleId: z.string().min(8),
      kind: z.enum(ASSET_KINDS),
      filename: z.string().min(1).max(120),
      contentType: z.string().min(3).max(120),
      byteSize: z.number().int().positive().max(MAX_UPLOAD_BYTES, `File is too large for Bridge upload (maximum ${MAX_UPLOAD_GB} GB)`).optional(),
      // Bridge default rule: only the rights owner (or a person authorised by
      // the owner) may upload. The uploader must confirm this for every
      // upload; the confirmation is recorded in the audit log below.
      ownerDeclaration: z.literal(true),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "asset.sign_upload");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    if (!canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload")) throw new Error("Forbidden");
    if (!(await uploadAllowedForKind(await getSql(), title, data.kind)))
      throw new Error("Uploads are closed for this status");
    if (!["master", "streaming_copy", "poster", "poster_vertical", "poster_horizontal", "thumbnail", "subtitle", "screener", "technical", "censor_certificate"].includes(data.kind))
      throw new Error("This asset kind is not supported by the OTT ingest uploader");
    const ingestValidation = validateOttIngestFile({
      kind: data.kind as OttIngestKind,
      filename: data.filename,
      contentType: data.contentType,
    });
    if (!ingestValidation.ok) throw new Error(ingestValidation.message);
    const { signUpload, titleAssetKey } = await import("./oci-object-storage.server");
    const key = titleAssetKey({
      ownerUserId: title.ownerUserId,
      titleId: title.id,
      kind: data.kind,
      filename: data.filename,
    });
    const signed = await signUpload({
      key,
      contentType: data.contentType,
      expiresIn: uploadUrlLifetimeSeconds(data.byteSize),
    });
    const id = randomBytes(16).toString("hex");
    const sql = await getSql();
    await sql`
      insert into bridge_assets (id, title_id, kind, s3_key, content_type, created_by)
      values (${id}, ${title.id}, ${data.kind}, ${key}, ${data.contentType}, ${actor.userId})
    `;
    let declaredIp: string | null = null;
    try {
      const { getRequestIP } = await import("@tanstack/react-start/server");
      declaredIp = getRequestIP({ xForwardedFor: true }) ?? null;
    } catch {
      declaredIp = null;
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.upload_signed",
      entityType: "bridge_asset",
      entityId: id,
      metadata: {
        titleId: title.id,
        kind: data.kind,
        ownerDeclaration: true,
        declarationVersion: "owner-upload-declaration-v1",
        declaredAt: new Date().toISOString(),
        declaredIp,
      },
    });
    return { assetId: id, ...signed };
  });

async function openUploadAsset(userId: string, assetId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "asset.sign_upload");
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    title_id: string;
    kind: string;
    s3_key: string;
    content_type: string | null;
    byte_size: number | null;
  }>`
    select id, title_id, kind, s3_key, content_type, byte_size
    from bridge_assets where id = ${assetId} limit 1
  `;
  const asset = rows[0];
  if (!asset) throw new Error("Asset not found");
  const title = await loadTitle(asset.title_id);
  if (
    !title ||
    !canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload") ||
    !(await uploadAllowedForKind(sql, title, asset.kind))
  ) {
    throw new Error("Upload confirmation is closed for this title");
  }
  return asset;
}

export const beginAssetMultipart = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    assetId: z.string().min(8),
    byteSize: z.number().int().positive().max(MAX_UPLOAD_BYTES, `File is too large for Bridge upload (maximum ${MAX_UPLOAD_GB} GB)`),
  }))
  .handler(async ({ context, data }) => {
    const asset = await openUploadAsset(context.userId, data.assetId);
    if (asset.byte_size != null) return { assetId: asset.id, alreadyVerified: true as const };
    const { beginMultipartUpload } = await import("./oci-object-storage.server");
    const expiresIn = uploadUrlLifetimeSeconds(data.byteSize);
    const started = await beginMultipartUpload({
      key: asset.s3_key,
      contentType: asset.content_type || "application/octet-stream",
      expiresIn,
    });
    return {
      assetId: asset.id,
      alreadyVerified: false as const,
      uploadId: started.uploadId,
      partBaseUrl: started.partBaseUrl,
      expiresAt: Date.now() + expiresIn * 1000,
    };
  });

export const commitAssetMultipart = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ assetId: z.string().min(8), partBaseUrl: z.string().url().max(2000) }))
  .handler(async ({ context, data }) => {
    const asset = await openUploadAsset(context.userId, data.assetId);
    if (asset.byte_size != null) return { committed: true };
    const { commitMultipartUpload } = await import("./oci-object-storage.server");
    await commitMultipartUpload(data.partBaseUrl, asset.s3_key);
    return { committed: true };
  });

export const abortAssetMultipart = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ assetId: z.string().min(8), partBaseUrl: z.string().url().max(2000) }))
  .handler(async ({ context, data }) => {
    const asset = await openUploadAsset(context.userId, data.assetId);
    const { abortMultipartUpload } = await import("./oci-object-storage.server");
    await abortMultipartUpload(data.partBaseUrl, asset.s3_key);
    return { aborted: true };
  });

export const confirmAssetUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      assetId: z.string().min(8),
      expectedByteSize: z.number().int().positive().optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "asset.sign_upload");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      kind: string;
      s3_key: string;
      created_by: string;
      content_type: string | null;
      byte_size: number | null;
    }>`
      select id, title_id, kind, s3_key, created_by, content_type, byte_size
      from bridge_assets where id = ${data.assetId} limit 1
    `;
    const asset = rows[0];
    if (!asset) throw new Error("Asset not found");
    const title = await loadTitle(asset.title_id);
    if (
      !title ||
      !canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload") ||
      !(await uploadAllowedForKind(sql, title, asset.kind))
    ) {
      throw new Error("Upload confirmation is closed for this title");
    }
    if (asset.byte_size != null)
      return { assetId: asset.id, byteSize: Number(asset.byte_size), verified: true };

    const { verifyObject, sealVerifiedObject } = await import("./oci-object-storage.server");
    const object = await verifyObject(asset.s3_key, asset.content_type);
    if (data.expectedByteSize != null && object.byteSize !== data.expectedByteSize) {
      throw new Error("Uploaded object size does not match the file that was sent");
    }
    if (!object.etag) throw new Error("Object ETag is required for immutable verification");
    // Use the immutable asset row ID, not a per-request UUID. If a browser timeout
    // leads to a duplicate confirmation while the first server call is still running,
    // both attempts target the same sealed object instead of creating orphan copies.
    const sealedKey = `${asset.s3_key}.verified/${asset.id}`;
    // Resume: a previous confirmation may have started (or finished) the OCI
    // copy before timing out. If the sealed copy already exists with the
    // right size, verify it directly instead of copying multi-GB again.
    let sealed: Awaited<ReturnType<typeof verifyObject>> | null = null;
    try {
      const existing = await verifyObject(sealedKey);
      if (existing.byteSize === object.byteSize && existing.etag) sealed = existing;
    } catch {
      sealed = null;
    }
    if (!sealed) {
      try {
        sealed = await sealVerifiedObject(asset.s3_key, sealedKey, object.etag, { timeoutMs: 240_000, pollIntervalMs: 2_000 });
      } catch (error) {
        if ((error as { code?: string })?.code === "OCI_COPY_IN_PROGRESS") {
          // Not a failure: the copy is still running in OCI. The client
          // auto-retries this idempotent confirmation until it verifies.
          return { assetId: asset.id, byteSize: object.byteSize, verified: false, pending: true };
        }
        throw error;
      }
    }
    if (sealed.byteSize !== object.byteSize || !sealed.etag) {
      throw new Error("Verified copy differs from the uploaded object");
    }
    // Persist asset/title/audit state first. Do not advance the migration queue
    // if persistence fails: its prior state remains the truthful state.
    const confirmed = await persistVerifiedAsset(sql, {
      assetId: asset.id,
      actorUserId: actor.userId,
      internalActor: Boolean(actor.internalRole),
      titleId: title.id,
      kind: asset.kind,
      byteSize: sealed.byteSize,
      contentType: sealed.contentType,
      checksum: sealed.etag,
      sourceKey: asset.s3_key,
      sealedKey,
    });
    if (confirmed) {
      // UPLOADED is only recorded after persistVerifiedAsset succeeds.
      await sql`
        update loop_media_migration_queue
        set status = 'UPLOADED', target_path = ${sealedKey}, updated_at = now()
        where title_id = ${title.id}
          and asset_kind = case when ${asset.kind} = 'screener' then 'TRAILER' else upper(${asset.kind}) end
          and status in ('PENDING_REUPLOAD', 'UPLOADED')
      `;
      await sql`
        update loop_media_migration_queue
        set status = 'VERIFIED', target_path = ${sealedKey}, updated_at = now()
        where title_id = ${title.id}
          and asset_kind = case when ${asset.kind} = 'screener' then 'TRAILER' else upper(${asset.kind}) end
          and status in ('UPLOADED', 'PENDING_REUPLOAD')
      `;
    }
    if (!confirmed) {
      const current = await sql<{
        byte_size: number | null;
      }>`select byte_size from bridge_assets where id = ${asset.id}`;
      if (current[0]?.byte_size != null) {
        // A concurrent confirmation persisted the asset successfully. Bring the
        // queue into line with that durable state before returning idempotently.
        await sql`
          update loop_media_migration_queue
          set status = 'UPLOADED', target_path = ${sealedKey}, updated_at = now()
          where title_id = ${title.id}
            and asset_kind = case when ${asset.kind} = 'screener' then 'TRAILER' else upper(${asset.kind}) end
            and status in ('PENDING_REUPLOAD', 'UPLOADED')
        `;
        await sql`
          update loop_media_migration_queue
          set status = 'VERIFIED', target_path = ${sealedKey}, updated_at = now()
          where title_id = ${title.id}
            and asset_kind = case when ${asset.kind} = 'screener' then 'TRAILER' else upper(${asset.kind}) end
            and status in ('UPLOADED', 'PENDING_REUPLOAD')
        `;
        return { assetId: asset.id, byteSize: Number(current[0].byte_size), verified: true };
      }
      throw new Error("Asset confirmation changed; retry after refreshing the title");
    }
    return { assetId: asset.id, byteSize: sealed.byteSize, verified: true };
  });

export const requestAssetDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ assetId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "asset.sign_download");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title_id: string;
      kind: string;
      s3_key: string;
      byte_size: number | null;
    }>`
      select id, title_id, kind, s3_key, byte_size from bridge_assets where id = ${data.assetId} and byte_size > 0 and (not (to_jsonb(bridge_assets) ? 'archived_at') or to_jsonb(bridge_assets)->>'archived_at' is null) limit 1
    `;
    const asset = rows[0];
    if (!asset) throw new Error("Not found");
    const title = await loadTitle(asset.title_id);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const entitled = await hasLicenseEntitlement(actor.userId, title.id);
    const decision = downloadDecision({
      kind: asset.kind,
      actorIsOwner: title.ownerUserId === actor.userId,
      actorIsInternal: Boolean(actor.internalRole),
      accountType: actor.accountType,
      hasLicenseEntitlement: entitled,
    });
    if (!decision.allow) {
      await writeAudit({
        actorUserId: actor.userId,
        action: "asset.download_denied",
        entityType: "bridge_asset",
        entityId: asset.id,
        metadata: { reason: decision.reason, kind: asset.kind },
      });
      throw new Error(decision.reason);
    }
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: asset.s3_key, expiresIn: 900 });
    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.download_signed",
      entityType: "bridge_asset",
      entityId: asset.id,
      metadata: { titleId: title.id, kind: asset.kind, expiresInSeconds: 900, scope: "single-asset" },
    });
    return signed;
  });

export const listTitleAssets = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const sql = await getSql();
    const buyer = actor.accountType === "buyer" && !actor.internalRole;
    const rows = await sql<{
      id: string; kind: string; s3_key: string; content_type: string | null;
      byte_size: number | null; created_at: string | Date;
    }>`
      select id, kind, s3_key, content_type, byte_size, created_at
      from bridge_assets where title_id = ${title.id} and byte_size > 0
        and (not (to_jsonb(bridge_assets) ? 'archived_at') or to_jsonb(bridge_assets)->>'archived_at' is null)
      order by created_at desc
    `;
    const labelsAvailable = await hasAssetDisplayLabelTable(sql);
    const labelRows = labelsAvailable
      ? await sql<{ asset_id: string; display_label: string }>`
          select distinct on (asset_id) asset_id, display_label
          from bridge_asset_display_label_events
          where title_id = ${title.id}
          order by asset_id, created_at desc, id desc
        `
      : [];
    const labels = new Map(labelRows.map((row) => [row.asset_id, row.display_label]));
    return {
      replacementPending: buyer ? [] : await replacementPendingKinds(sql, title.id),
      displayLabelsAvailable: labelsAvailable,
      assets: rows
        .filter((r) => !buyer || !["master", "streaming_copy", "technical", "censor_certificate"].includes(r.kind))
        .map((r) => ({
          id: r.id, kind: r.kind,
          displayLabel: labels.get(r.id) ?? defaultAssetDisplayLabel(r.kind),
          displayLabelCustom: labels.has(r.id),
          key: buyer ? null : r.s3_key, contentType: r.content_type,
          byteSize: r.byte_size, verified: Number(r.byte_size) > 0,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })),
    };
  });


/**
 * Lists the Production register for one title without returning OCI object keys.
 * Each row is visibility-checked against the canonical Bridge title before it
 * can be returned to an owner or an authorized internal reviewer.
 */

/** Super Admin-only append-only display-label change for one existing asset. */
export const setTitleAssetDisplayLabel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8), assetId: z.string().min(8),
    displayLabel: z.string().trim().min(1).max(80),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" || !actor.emailVerified)
      throw new Error("Only a verified Super Admin can edit media display labels");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    const sql = await getSql();
    if (!(await hasAssetDisplayLabelTable(sql)))
      throw new Error("Media label history migration is pending. No asset data was changed.");
    const displayLabel = data.displayLabel.trim();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; title_id: string; kind: string }>`
        select id, title_id, kind from bridge_assets
        where id = ${data.assetId} and title_id = ${title.id} for update
      `;
      const asset = rows[0];
      if (!asset) throw new Error("Asset not found for this title");
      const currentRows = await tx<{ display_label: string }>`
        select display_label from bridge_asset_display_label_events
        where asset_id = ${asset.id} order by created_at desc, id desc limit 1
      `;
      const previousLabel = currentRows[0]?.display_label ?? defaultAssetDisplayLabel(asset.kind);
      if (previousLabel === displayLabel)
        return { changed: false as const, displayLabel, assetId: asset.id };
      await tx`
        insert into bridge_asset_display_label_events
          (asset_id, title_id, previous_label, display_label, changed_by)
        values (${asset.id}, ${title.id}, ${previousLabel}, ${displayLabel}, ${actor.userId})
      `;
      await writeAudit({
        actorUserId: actor.userId, action: "asset.display_label_changed",
        entityType: "bridge_asset", entityId: asset.id,
        metadata: {
          titleId: title.id, previousLabel, displayLabel,
          technicalKindPreserved: true, storageObjectChanged: false,
          verificationStateChanged: false,
        },
      }, tx);
      return { changed: true as const, displayLabel, assetId: asset.id };
    });
  });

/** Append-only label history is visible only to a verified Super Admin. */
export const listTitleAssetDisplayLabelHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" || !actor.emailVerified)
      throw new Error("Super Admin access required");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    const sql = await getSql();
    if (!(await hasAssetDisplayLabelTable(sql)))
      return { available: false as const, events: [] };
    const rows = await sql<{
      id: string; asset_id: string; previous_label: string; display_label: string;
      changed_by: string; created_at: string | Date;
    }>`
      select id, asset_id, previous_label, display_label, changed_by, created_at
      from bridge_asset_display_label_events where title_id = ${title.id}
      order by created_at desc, id desc limit 100
    `;
    return {
      available: true as const,
      events: rows.map((row) => ({
        id: row.id, assetId: row.asset_id, previousLabel: row.previous_label,
        displayLabel: row.display_label, changedBy: row.changed_by,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
    };
  });

export const listProductionAssets = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType === "buyer" && !actor.internalRole) throw new Error("Not found");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");

    const sql = await getSql();
    const rows = await sql<{
      id: string;
      category: string;
      file_name: string;
      file_size: number | string;
      content_type: string | null;
      source_kind: string | null;
      verified_source: boolean;
    }>`
      select
        production_asset.id,
        production_asset.category,
        production_asset.file_name,
        production_asset.file_size,
        production_asset.content_type,
        production_asset.tags->>'source_kind' as source_kind,
        case
          when nullif(production_asset.tags->>'source_asset_id', '') is null then false
          else coalesce(
            source_asset.byte_size > 0
            and source_asset.storage_business_state = 'ACTIVE'
            and source_asset.restore_state = 'READY',
            false
          )
        end as verified_source
      from bridge_production_assets production_asset
      left join bridge_assets source_asset
        on source_asset.id = production_asset.tags->>'source_asset_id'
      where production_asset.title_id = ${title.id}
      order by production_asset.created_at desc, production_asset.id
      limit 500
    `;

    return {
      assets: rows.map((row) => ({
        id: row.id,
        category: row.category,
        fileName: row.file_name,
        fileSize: Number(row.file_size ?? 0),
        contentType: row.content_type,
        sourceKind: row.source_kind,
        verifiedSource: row.verified_source,
      })),
    };
  });

/**
 * Super Admin: archive the current trailer and/or vertical poster
 * (record only — the storage object is retained, never deleted here)
 * and notify the owner to upload fresh files. Upload re-opens for
 * exactly those kinds until a fresh verified asset arrives.
 */
export const requestAssetReplacement = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      titleId: z.string().min(8),
      kinds: z.array(z.enum(REPLACEMENT_KINDS)).min(1).max(2),
      reason: z.string().trim().max(300).optional(),
      confirm: z.literal(true),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin" || !actor.emailVerified)
      throw new Error("Only Super Admin can request an asset replacement");
    const kinds = [...new Set(data.kinds)];
    const assetKinds = kinds.flatMap((k) => [...REPLACEMENT_ASSET_KINDS[k]]);
    const sql = await getSql();
    if (!(await hasAssetArchiveColumn(sql)))
      throw new Error("First apply Database Updates -> Duplicate master archive (asset archive columns), then retry");
    const requestId = randomBytes(8).toString("hex");
    const result = await sql.transaction(async (tx) => {
      const [title] = await tx<{ id: string; name: string; owner_user_id: string; poster_key: string | null }>`
        select id, name, owner_user_id, poster_key from bridge_titles
        where id = ${data.titleId} for update`;
      if (!title) throw new Error("Not found");
      if (!title.owner_user_id) throw new Error("Title owner is missing; notification cannot be delivered");
      const archived = await tx<{ id: string; kind: string; s3_key: string; byte_size: number | null }>`
        update bridge_assets
        set archived_at = now(), archived_by = ${actor.userId},
            archive_reason = ${"replacement_requested" + (data.reason ? ": " + data.reason : "")}
        where title_id = ${title.id} and kind = any(${assetKinds})
          and byte_size > 0 and archived_at is null
        returning id, kind, s3_key, byte_size`;
      if (kinds.includes("vertical_poster") && title.poster_key) {
        const posterArchived = archived.some(
          (a) =>
            (a.kind === "poster" || a.kind === "poster_vertical") &&
            (a.s3_key === title.poster_key ||
              title.poster_key === `${a.s3_key}.verified/${a.id}`),
        );
        if (posterArchived)
          await tx`update bridge_titles set poster_key = null, updated_at = now() where id = ${title.id}`;
      }
      // Loop must not keep serving the archived trailer/poster.
      await tx`
        update loop_media_migration_queue
        set status = 'PENDING_REUPLOAD', target_path = null, updated_at = now()
        where title_id = ${title.id}
          and asset_kind = any(${kinds.flatMap((k) => (k === "trailer" ? ["TRAILER"] : ["POSTER", "POSTER_VERTICAL"]))})`
        .catch(() => undefined);
      const message = replacementOwnerMessage(title.name, kinds);
      await tx`
        insert into bridge_notifications(
          event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
        ) values (
          ${`asset-replacement:${requestId}`}, ${title.owner_user_id}, 'UPLOAD',
          ${`Fresh ${replacementLabels(kinds)} needed: ${title.name}`}, ${message},
          ${`/title/${title.id}`}, 'bridge_title', ${title.id}
        ) on conflict (event_key) do nothing`;
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "asset.replacement_requested",
          entityType: "bridge_title",
          entityId: title.id,
          metadata: {
            requestId,
            kinds,
            reason: data.reason ?? null,
            archivedAssetIds: archived.map((a) => a.id),
            archivedKinds: archived.map((a) => a.kind),
            storageObjectRetained: true,
            ownerNotified: true,
          },
        },
        tx,
      );
      return { titleName: title.name, ownerUserId: title.owner_user_id, archived };
    });
    // Best-effort email; the in-app notification above is the record.
    let ownerEmailSent = false;
    try {
      const [owner] = await sql<{ email: string; display_name: string | null }>`
        select email, display_name from bridge_profiles where user_id = ${result.ownerUserId} limit 1`;
      if (owner?.email) {
        const { sendBridgeMail } = await import("./mail.server");
        await sendBridgeMail({
          to: owner.email,
          subject: `Fresh ${replacementLabels(kinds)} needed: ${result.titleName}`,
          text: `Hello ${owner.display_name ?? "Cinema Owner"},\n\n${replacementOwnerMessage(result.titleName, kinds)}\n\nSign in: https://bridge.crayonspictures.in/title/${data.titleId}\n`,
        });
        ownerEmailSent = true;
      }
    } catch {
      ownerEmailSent = false;
    }
    return {
      ok: true as const,
      requestId,
      kinds,
      archivedCount: result.archived.length,
      archivedAssetIds: result.archived.map((a) => a.id),
      ownerNotified: true,
      ownerEmailSent,
    };
  });

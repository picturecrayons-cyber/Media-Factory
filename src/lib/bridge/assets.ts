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
import { validateOttIngestFile, type OttIngestKind } from "./ott-ingest-spec";

const UPLOADABLE: ReadonlySet<string> = new Set(["DRAFT", "UPLOADING", "PREPARING"]);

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
      byteSize: z.number().int().positive().max(200 * 1024 * 1024 * 1024).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "asset.sign_upload");
    const title = await loadTitle(data.titleId);
    if (!title) throw new Error("Not found");
    if (!canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload")) throw new Error("Forbidden");
    if (!UPLOADABLE.has(title.status)) throw new Error("Uploads are closed for this status");
    if (!["master", "poster", "poster_vertical", "poster_horizontal", "thumbnail", "subtitle", "screener", "technical", "censor_certificate"].includes(data.kind))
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
    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.upload_signed",
      entityType: "bridge_asset",
      entityId: id,
      metadata: { titleId: title.id, kind: data.kind },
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
    s3_key: string;
    content_type: string | null;
    byte_size: number | null;
  }>`
    select id, title_id, s3_key, content_type, byte_size
    from bridge_assets where id = ${assetId} limit 1
  `;
  const asset = rows[0];
  if (!asset) throw new Error("Asset not found");
  const title = await loadTitle(asset.title_id);
  if (!title || !canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload") || !UPLOADABLE.has(title.status)) {
    throw new Error("Upload confirmation is closed for this title");
  }
  return asset;
}

export const beginAssetMultipart = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    assetId: z.string().min(8),
    byteSize: z.number().int().positive().max(200 * 1024 * 1024 * 1024),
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
    if (!title || !canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload") || !UPLOADABLE.has(title.status)) {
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
    const sealed = await sealVerifiedObject(asset.s3_key, sealedKey, object.etag);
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
      select id, title_id, kind, s3_key, byte_size from bridge_assets where id = ${data.assetId} and byte_size > 0 limit 1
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
    const signed = await signDownload({ key: asset.s3_key });
    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.download_signed",
      entityType: "bridge_asset",
      entityId: asset.id,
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
      id: string;
      kind: string;
      s3_key: string;
      content_type: string | null;
      byte_size: number | null;
      created_at: string | Date;
    }>`
      select id, kind, s3_key, content_type, byte_size, created_at
      from bridge_assets where title_id = ${title.id} and byte_size > 0 order by created_at desc
    `;
    return {
      assets: rows
        .filter((r) => !buyer || !["master", "technical", "censor_certificate"].includes(r.kind))
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          key: buyer ? null : r.s3_key,
          contentType: r.content_type,
          byteSize: r.byte_size,
          verified: Number(r.byte_size) > 0,
          createdAt:
            r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })),
    };
  });


/**
 * Lists the Production register for one title without returning OCI object keys.
 * Each row is visibility-checked against the canonical Bridge title before it
 * can be returned to an owner or an authorized internal reviewer.
 */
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
            and source_asset.restore_state = 'READY'
            and production_asset.tags->>'verification_method' = 'OCI_HEAD_AND_SHA256_READBACK'
            and production_asset.tags->>'sha256' ~ '^[a-f0-9]{64}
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


const AUTO_MAP_TITLE_IDS = new Set([
  "858f0ec5a11bc9acd2e9c20266541a3a",
  "f15e0a5385aaf8365f6ad730de747da0",
  "cb8c141dc72d727a53a4f35d8851e100",
]);

function productionCategoryForAssetKind(kind: string): string | null {
  if (kind === "master" || kind === "screener") return "raw_video";
  if (["poster", "poster_vertical", "poster_horizontal", "thumbnail"].includes(kind)) return "stills";
  if (["subtitle", "technical", "censor_certificate"].includes(kind)) return "documents";
  return null;
}

/**
 * Create Production register references to already stored OCI assets.
 * This workflow performs HEAD + streamed SHA-256 read-back only: it never
 * uploads, copies, moves, overwrites, deletes, or changes an OCI object.
 */
export const autoMapVerifiedProductionAssets = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Forbidden");
    assertPermission(actor, "title.ingest_internal");
    if (!AUTO_MAP_TITLE_IDS.has(data.titleId)) throw new Error("Automatic mapping is restricted to the approved three-title scope");

    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const sql = await getSql();
    const candidates = await sql<{
      id: string;
      kind: string;
      s3_key: string;
      content_type: string | null;
      byte_size: number | string;
      storage_business_state: string;
      restore_state: string;
    }>`
      select id, kind, s3_key, content_type, byte_size, storage_business_state, restore_state
      from bridge_assets
      where title_id = ${title.id}
        and byte_size > 0
        and storage_business_state = 'ACTIVE'
        and restore_state = 'READY'
        and nullif(s3_key, '') is not null
      order by created_at asc, id asc
    `;

    const { readObjectSha256, verifyObject } = await import("./oci-object-storage.server");
    let mapped = 0;
    let alreadyMapped = 0;
    let unsupported = 0;
    const verified: Array<{ assetId: string; kind: string; category: string; byteSize: number; sha256: string; fileName: string; contentType: string | null; objectKey: string; existingProductionAssetId: string | null }> = [];

    // Verify every candidate before the first database write. A failed object
    // leaves the Production register untouched; a retry is safe and idempotent.
    for (const asset of candidates) {
      const category = productionCategoryForAssetKind(asset.kind);
      if (!category) { unsupported += 1; continue; }

      const existing = await sql<{ id: string; file_path: string }>`
        select id, file_path from bridge_production_assets
        where title_id = ${title.id} and tags->>'source_asset_id' = ${asset.id}
        limit 1
      `;
      if (existing.length && existing[0].file_path !== asset.s3_key) {
        throw new Error(`Existing Production mapping points to a different OCI object for asset ${asset.id}`);
      }

      const head = await verifyObject(asset.s3_key, asset.content_type);
      const byteSize = Number(asset.byte_size);
      if (!Number.isSafeInteger(byteSize) || byteSize <= 0 || head.byteSize !== byteSize) {
        throw new Error(`OCI HEAD size does not match the Bridge record for asset ${asset.id}`);
      }
      if (asset.content_type && head.contentType !== asset.content_type) {
        throw new Error(`OCI content type does not match the Bridge record for asset ${asset.id}`);
      }
      const readback = await readObjectSha256(asset.s3_key, byteSize);
      const fileName = asset.s3_key.split("/").filter(Boolean).at(-1) || `asset-${asset.id}`;
      verified.push({
        assetId: asset.id, kind: asset.kind, category, byteSize,
        sha256: readback.sha256, fileName, contentType: asset.content_type, objectKey: asset.s3_key,
        existingProductionAssetId: existing[0]?.id ?? null,
      });
    }

    for (const asset of verified) {
      const tags = {
        source_asset_id: asset.assetId,
        source_kind: asset.kind,
        sha256: asset.sha256,
        verified_at: new Date().toISOString(),
        verification_method: "OCI_HEAD_AND_SHA256_READBACK",
        mapping_method: "EXISTING_OBJECT_REFERENCE_NO_COPY",
      };
      if (asset.existingProductionAssetId) {
        const updated = await sql<{ id: string }>`
          update bridge_production_assets
          set tags = coalesce(tags, '{}'::jsonb) || ${JSON.stringify(tags)}::jsonb,
              updated_at = now()
          where id = ${asset.existingProductionAssetId}
            and title_id = ${title.id}
            and file_path = ${asset.objectKey}
          returning id
        `;
        if (updated.length) alreadyMapped += 1;
        continue;
      }
      const inserted = await sql<{ id: string }>`
        insert into bridge_production_assets
          (title_id, category, file_name, file_path, file_size, content_type, tags)
        select
          ${title.id}, ${asset.category}, ${asset.fileName}, ${asset.objectKey},
          ${asset.byteSize}, ${asset.contentType}, ${JSON.stringify(tags)}::jsonb
        where not exists (
          select 1 from bridge_production_assets
          where title_id = ${title.id} and tags->>'source_asset_id' = ${asset.assetId}
        )
        returning id
      `;
      if (inserted.length) mapped += 1;
      else alreadyMapped += 1;
    }

    // Populate only empty title pointers from assets whose OCI bytes were
    // actually read back and hashed during this run. Existing pointers are immutable here.
    const verifiedPosterKey = verified.filter((item) => ["poster", "poster_vertical"].includes(item.kind)).at(-1)?.objectKey ?? null;
    const verifiedMasterKey = verified.filter((item) => item.kind === "master").at(-1)?.objectKey ?? null;
    if (verifiedPosterKey || verifiedMasterKey) {
      await sql`
        update bridge_titles
        set poster_key = coalesce(poster_key, ${verifiedPosterKey}),
            master_key = coalesce(master_key, ${verifiedMasterKey}),
            updated_at = now()
        where id = ${title.id}
      `;
    }

    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.production_no_copy_auto_map",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: {
        mapped,
        alreadyMapped,
        unsupported,
        verification: "OCI_HEAD_AND_SHA256_READBACK",
        objectMutation: "NONE",
        assetIds: verified.map((item) => item.assetId),
      },
    });
    return { titleId: title.id, mapped, alreadyMapped, unsupported, verifiedAssetCount: verified.length };
  });

            and nullif(production_asset.tags->>'verified_at', '') is not null,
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


const AUTO_MAP_TITLE_IDS = new Set([
  "858f0ec5a11bc9acd2e9c20266541a3a",
  "f15e0a5385aaf8365f6ad730de747da0",
  "cb8c141dc72d727a53a4f35d8851e100",
]);

function productionCategoryForAssetKind(kind: string): string | null {
  if (kind === "master" || kind === "screener") return "raw_video";
  if (["poster", "poster_vertical", "poster_horizontal", "thumbnail"].includes(kind)) return "stills";
  if (["subtitle", "technical", "censor_certificate"].includes(kind)) return "documents";
  return null;
}

/**
 * Create Production register references to already stored OCI assets.
 * This workflow performs HEAD + streamed SHA-256 read-back only: it never
 * uploads, copies, moves, overwrites, deletes, or changes an OCI object.
 */
export const autoMapVerifiedProductionAssets = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Forbidden");
    assertPermission(actor, "title.ingest_internal");
    if (!AUTO_MAP_TITLE_IDS.has(data.titleId)) throw new Error("Automatic mapping is restricted to the approved three-title scope");

    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const sql = await getSql();
    const candidates = await sql<{
      id: string;
      kind: string;
      s3_key: string;
      content_type: string | null;
      byte_size: number | string;
      storage_business_state: string;
      restore_state: string;
    }>`
      select id, kind, s3_key, content_type, byte_size, storage_business_state, restore_state
      from bridge_assets
      where title_id = ${title.id}
        and byte_size > 0
        and storage_business_state = 'ACTIVE'
        and restore_state = 'READY'
        and nullif(s3_key, '') is not null
      order by created_at asc, id asc
    `;

    const { readObjectSha256, verifyObject } = await import("./oci-object-storage.server");
    let mapped = 0;
    let alreadyMapped = 0;
    let unsupported = 0;
    const verified: Array<{ assetId: string; kind: string; category: string; byteSize: number; sha256: string }> = [];

    for (const asset of candidates) {
      const category = productionCategoryForAssetKind(asset.kind);
      if (!category) { unsupported += 1; continue; }

      const existing = await sql<{ id: string }>`
        select id from bridge_production_assets
        where title_id = ${title.id} and tags->>'source_asset_id' = ${asset.id}
        limit 1
      `;
      if (existing.length) { alreadyMapped += 1; continue; }

      const head = await verifyObject(asset.s3_key, asset.content_type);
      const byteSize = Number(asset.byte_size);
      if (!Number.isSafeInteger(byteSize) || byteSize <= 0 || head.byteSize !== byteSize) {
        throw new Error(`OCI HEAD size does not match the Bridge record for asset ${asset.id}`);
      }
      if (asset.content_type && head.contentType !== asset.content_type) {
        throw new Error(`OCI content type does not match the Bridge record for asset ${asset.id}`);
      }
      const readback = await readObjectSha256(asset.s3_key, byteSize);
      const fileName = asset.s3_key.split("/").filter(Boolean).at(-1) || `asset-${asset.id}`;
      const tags = {
        source_asset_id: asset.id,
        source_kind: asset.kind,
        sha256: readback.sha256,
        verified_at: new Date().toISOString(),
        verification_method: "OCI_HEAD_AND_SHA256_READBACK",
        mapping_method: "EXISTING_OBJECT_REFERENCE_NO_COPY",
      };
      const inserted = await sql<{ id: string }>`
        insert into bridge_production_assets
          (title_id, category, file_name, file_path, file_size, content_type, tags)
        select
          ${title.id}, ${category}, ${fileName}, ${asset.s3_key},
          ${byteSize}, ${asset.content_type}, ${JSON.stringify(tags)}::jsonb
        where not exists (
          select 1 from bridge_production_assets
          where title_id = ${title.id} and tags->>'source_asset_id' = ${asset.id}
        )
        returning id
      `;
      if (inserted.length) {
        mapped += 1;
        verified.push({ assetId: asset.id, kind: asset.kind, category, byteSize, sha256: readback.sha256 });
      } else {
        alreadyMapped += 1;
      }
    }

    // Preserve any existing title pointers. Only populate genuinely empty slots.
    await sql`
      update bridge_titles t set
        poster_key = coalesce(t.poster_key, (
          select a.s3_key from bridge_assets a
          where a.title_id = t.id and a.kind in ('poster', 'poster_vertical')
            and a.byte_size > 0 and a.storage_business_state = 'ACTIVE' and a.restore_state = 'READY'
          order by a.created_at desc limit 1
        )),
        master_key = coalesce(t.master_key, (
          select a.s3_key from bridge_assets a
          where a.title_id = t.id and a.kind = 'master'
            and a.byte_size > 0 and a.storage_business_state = 'ACTIVE' and a.restore_state = 'READY'
          order by a.created_at desc limit 1
        )),
        updated_at = now()
      where t.id = ${title.id}
    `;

    await writeAudit({
      actorUserId: actor.userId,
      action: "asset.production_no_copy_auto_map",
      entityType: "bridge_title",
      entityId: title.id,
      metadata: {
        mapped,
        alreadyMapped,
        unsupported,
        verification: "OCI_HEAD_AND_SHA256_READBACK",
        objectMutation: "NONE",
        assetIds: verified.map((item) => item.assetId),
      },
    });
    return { titleId: title.id, mapped, alreadyMapped, unsupported, verified };
  });

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { ASSET_KINDS } from "./types";
import { assertPermission, canOperateOnTitle, canReadTitle, canReplaceAsset, hasStaffPermission } from "./rbac";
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
    replacement_of_asset_id: string | null;
  }>`
    select id, title_id, s3_key, content_type, byte_size, replacement_of_asset_id
    from bridge_assets where id = ${assetId} limit 1
  `;
  const asset = rows[0];
  if (!asset) throw new Error("Asset not found");
  const title = await loadTitle(asset.title_id);
  if (!title || !canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload") ||
      (asset.replacement_of_asset_id ? actor.internalRole !== "super_admin" : !UPLOADABLE.has(title.status))) {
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
      replacement_of_asset_id: string | null;
    }>`
      select id, title_id, kind, s3_key, created_by, content_type, byte_size, replacement_of_asset_id
      from bridge_assets where id = ${data.assetId} limit 1
    `;
    const asset = rows[0];
    if (!asset) throw new Error("Asset not found");
    const title = await loadTitle(asset.title_id);
    if (!title || !canOperateOnTitle(actor, title, "asset.sign_upload", "asset.sign_upload") ||
        (asset.replacement_of_asset_id ? actor.internalRole !== "super_admin" : !UPLOADABLE.has(title.status))) {
      throw new Error("Upload confirmation is closed for this title");
    }
    if (asset.byte_size != null)
      return { assetId: asset.id, byteSize: Number(asset.byte_size), verified: true };

    const { verifyObject, sealVerifiedObject, computeObjectSha256 } = await import("./oci-object-storage.server");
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
    const digest = await computeObjectSha256(sealedKey, sealed.byteSize);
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
      checksum: digest.sha256,
      checksumSha256: digest.sha256,
      sourceKey: asset.s3_key,
      sealedKey,
    });
    if (confirmed && !asset.replacement_of_asset_id) {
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
        // A concurrent confirmation persisted the asset successfully. Only
        // ordinary ingest advances the migration queue; replacements do not.
        if (!asset.replacement_of_asset_id) {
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
        return { assetId: asset.id, byteSize: Number(current[0].byte_size), verified: true };
      }
      throw new Error("Asset confirmation changed; retry after refreshing the title");
    }
    return { assetId: asset.id, byteSize: sealed.byteSize, verified: true };
  });


/** Super Admin replacement creates a new immutable version; it never mutates the prior row/object. */
export const requestAssetReplacement = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    assetId: z.string().min(8),
    filename: z.string().min(1).max(120),
    contentType: z.string().min(3).max(120),
    reason: z.string().trim().min(10).max(1000),
    byteSize: z.number().int().positive().max(200 * 1024 * 1024 * 1024).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReplaceAsset(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const sourceRows = await sql<{
      id: string; title_id: string; kind: string; created_by: string | null;
      version_root: string; version_number: number; latest_asset_id: string;
      s3_key: string; content_type: string | null; byte_size: number | null; replacement_of_asset_id: string | null;
    }>`
      select a.id, a.title_id, a.kind, a.created_by, a.s3_key, a.content_type, a.byte_size, a.replacement_of_asset_id,
        v.lineage_root_asset_id as version_root,
        v.version_number,
        (select v2.asset_id from bridge_asset_versions v2
          where v2.lineage_root_asset_id = v.lineage_root_asset_id
          order by v2.version_number desc limit 1) as latest_asset_id
      from bridge_assets a
      join bridge_asset_versions v on v.asset_id = a.id
      where a.id = ${data.assetId}
      limit 1
    `;
    const source = sourceRows[0];
    if (!source) throw new Error("Asset version not found");
    if (source.latest_asset_id !== source.id) throw new Error("Only the latest asset version can be replaced");
    const title = await loadTitle(source.title_id);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const ingestValidation = validateOttIngestFile({
      kind: source.kind as OttIngestKind,
      filename: data.filename,
      contentType: data.contentType,
    });
    if (!ingestValidation.ok) throw new Error(ingestValidation.message);
    if (source.byte_size == null && !source.replacement_of_asset_id) {
      throw new Error("The source asset must be verified before it can be replaced");
    }
    if (source.replacement_of_asset_id && source.byte_size == null) {
      const { signUpload } = await import("./oci-object-storage.server");
      const signed = await signUpload({
        key: source.s3_key,
        contentType: source.content_type || data.contentType,
        expiresIn: uploadUrlLifetimeSeconds(data.byteSize),
      });
      await writeAudit({
        actorUserId: actor.userId,
        action: "asset.replacement_upload_resigned",
        entityType: "bridge_asset",
        entityId: source.id,
        metadata: { titleId: title.id, version: source.version_number, replacesAssetId: source.replacement_of_asset_id },
      });
      return { assetId: source.id, replacesAssetId: source.replacement_of_asset_id, version: source.version_number, ...signed };
    }
    const { signUpload, titleAssetKey } = await import("./oci-object-storage.server");
    const assetId = randomBytes(16).toString("hex");
    const key = titleAssetKey({
      ownerUserId: title.ownerUserId,
      titleId: title.id,
      kind: source.kind,
      filename: `${data.filename}.${assetId.slice(0, 8)}`,
    });
    const nextVersion = Number(source.version_number) + 1;
    await sql.transaction(async (tx) => {
      const inserted = await tx<{ asset_id: string }>`
        with new_asset as (
          insert into bridge_assets
            (id, title_id, kind, s3_key, content_type, created_by, replacement_of_asset_id)
          values
            (${assetId}, ${title.id}, ${source.kind}, ${key}, ${data.contentType}, ${actor.userId}, ${source.id})
          returning id
        ), new_version as (
          insert into bridge_asset_versions
            (title_id, asset_group, asset_type, version, s3_key, checksum_sha256,
             byte_size, technical_metadata, processing_state, created_by,
             asset_id, lineage_root_asset_id, version_number, supersedes_asset_id, replacement_reason)
          select
            ${title.id},
            case
              when ${source.kind} in ('master','screener','trailer') then 'VIDEO'
              when ${source.kind} in ('audio','audio_master') then 'AUDIO'
              when ${source.kind} in ('subtitle','captions','closed_caption') then 'SUBTITLE'
              when ${source.kind} in ('poster','poster_vertical','poster_horizontal','thumbnail') then 'ARTWORK'
              when ${source.kind} in ('promo','promo_video') then 'PROMO'
              when ${source.kind} in ('accessibility','audio_description') then 'ACCESSIBILITY'
              else 'DOCUMENT'
            end,
            ${source.kind}, ${nextVersion}, ${`${key}.verified/${assetId}`}, null, null,
            jsonb_build_object('replacementFilename', ${data.filename}),
            'PROCESSING', ${actor.userId}, id, ${source.version_root},
            ${nextVersion}, ${source.id}, ${data.reason}
          from new_asset returning asset_id
        )
        select asset_id from new_version
      `;
      if (!inserted[0]) throw new Error("Replacement version could not be recorded");
      await writeAudit({
        actorUserId: actor.userId,
        action: "asset.replacement_requested",
        entityType: "bridge_asset",
        entityId: assetId,
        metadata: { titleId: title.id, replacesAssetId: source.id, version: nextVersion, reason: data.reason },
      }, tx);
    });
    const signed = await signUpload({ key, contentType: data.contentType, expiresIn: uploadUrlLifetimeSeconds(data.byteSize) });
    return { assetId, replacesAssetId: source.id, version: nextVersion, ...signed };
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
    // The list DTO is not a security boundary: block direct-ID downloads too.
    if (!actor.internalRole && ["censor_certificate", "legal_evidence", "ownership_document"].includes(asset.kind)) {
      await writeAudit({
        actorUserId: actor.userId,
        action: "asset.download_denied",
        entityType: "bridge_asset",
        entityId: asset.id,
        metadata: { reason: "restricted_evidence", kind: asset.kind },
      });
      throw new Error("Not found");
    }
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
  .validator(z.object({
    titleId: z.string().min(8),
    cursor: z.string().regex(/^\d+$/).optional(),
    pageSize: z.number().int().min(1).max(100).default(50),
  }))
  .handler(async ({ context, data }) => {
    const actor = await requireVerifiedActor(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const sql = await getSql();
    const buyer = actor.accountType === "buyer" && !actor.internalRole;
    const offset = Number(data.cursor ?? "0");
    const rows = await sql<{
      id: string; kind: string; s3_key: string; content_type: string | null;
      byte_size: number | null; created_by: string | null; created_at: string | Date;
      checksum: string | null; storage_business_state: string | null; restore_state: string | null;
      storage_object_id: string | null; storage_provider: string | null; storage_bucket: string | null; verified_object_key: string | null;
      storage_verified_at: string | Date | null; checksum_sha256: string | null; content_sha256: string | null;
      source_title_id: string | null; verified_object_without_provenance: boolean; cross_title_object_mismatch: boolean; version_number: number | null;
      lineage_root_asset_id: string | null; supersedes_asset_id: string | null;
      replacement_reason: string | null;
    }>`
      select
        a.id, a.kind, a.s3_key, a.content_type, a.byte_size, a.created_by, a.created_at,
        a.storage_business_state, a.restore_state, a.storage_object_id, a.storage_provider, a.storage_bucket,
        a.verified_object_key, a.storage_verified_at, a.checksum_sha256, a.content_sha256,
        ds.title_id as source_title_id,
        exists (
          select 1 from bridge_dit_storage_objects orphan
          join bridge_dit_ingest_sessions orphan_session on orphan_session.id = orphan.session_id
          where orphan_session.title_id = a.title_id
            and orphan.object_key = a.s3_key
            and orphan.status = 'VERIFIED'
            and orphan.copy_type = 'PRIMARY'
        ) as verified_object_without_provenance,
        exists (
          select 1 from bridge_dit_storage_objects cross_object
          join bridge_dit_ingest_sessions cross_session on cross_session.id = cross_object.session_id
          where cross_object.object_key = a.s3_key
            and cross_session.title_id <> a.title_id
            and cross_object.status = 'VERIFIED'
            and cross_object.copy_type = 'PRIMARY'
        ) as cross_title_object_mismatch,
        av.version_number, av.lineage_root_asset_id, av.supersedes_asset_id, av.replacement_reason,
        (
          select nullif(al.metadata::jsonb ->> 'checksum', '')
          from bridge_audit_logs al
          where al.entity_type = 'bridge_asset' and al.entity_id = a.id
            and al.action = 'asset.upload_verified'
          order by al.created_at desc limit 1
        ) as checksum
      from bridge_assets a
      left join bridge_asset_versions av on av.asset_id = a.id
      left join bridge_dit_storage_objects so on so.id = a.storage_object_id
      left join bridge_dit_ingest_sessions ds on ds.id = so.session_id
      where a.title_id = ${title.id}
        and (not ${buyer} or a.kind not in ('master','technical','censor_certificate'))
        and (${Boolean(actor.internalRole)} or a.kind not in ('censor_certificate','legal_evidence','ownership_document'))
      order by a.created_at desc, a.id desc
      limit ${data.pageSize + 1} offset ${offset}
    `;
    const page = rows.slice(0, data.pageSize);
    const unmappedObjects = await sql<{
      id: string; relative_path: string; object_key: string; byte_size: number | string; sha256: string | null; verified_at: string | Date;
    }>`
      select so.id, so.relative_path, so.object_key, f.byte_size, f.sha256, so.verified_at
      from bridge_dit_storage_objects so
      join bridge_dit_ingest_sessions ds on ds.id = so.session_id
      join bridge_dit_ingest_files f on f.session_id = so.session_id and f.relative_path = so.relative_path
      where ds.title_id = ${title.id}
        and so.status = 'VERIFIED' and so.copy_type = 'PRIMARY'
        and not exists (
          select 1 from bridge_assets a
          where a.title_id = ds.title_id and a.s3_key = so.object_key
        )
      order by so.verified_at desc, so.id
      limit ${data.pageSize + 1} offset ${offset}
    `;
    return {
      assets: [
        ...page.map((r) => {
        const originalKey = r.s3_key.split(".verified/")[0];
        const fileName = originalKey.split("/").pop() || r.kind;
        const mismatch = Boolean(r.cross_title_object_mismatch || (r.storage_object_id && (
          !r.source_title_id || r.source_title_id !== title.id || r.verified_object_key !== r.s3_key
        )));
        const verified = !mismatch && Number(r.byte_size) > 0 &&
          /^[a-f0-9]{64}$/i.test(r.content_sha256 || r.checksum_sha256 || "") &&
          r.s3_key.includes(".verified/");
        return {
          id: r.id, kind: r.kind, fileName, contentType: r.content_type, byteSize: r.byte_size,
          checksum: buyer ? null : (r.content_sha256 || r.checksum_sha256 || r.checksum),
          createdBy: buyer ? null : r.created_by,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          storageState: r.storage_business_state, restoreState: r.restore_state,
          verified, associationStatus: mismatch ? "MISMATCH" : verified ? "VERIFIED" : r.verified_object_without_provenance ? "UNMAPPED" : "PENDING",
          versionNumber: r.version_number ?? 1, lineageRootAssetId: r.lineage_root_asset_id ?? r.id,
          supersedesAssetId: r.supersedes_asset_id,
          replacementReason: actor.internalRole ? r.replacement_reason : null,
          hasOciProvenance: Boolean((r.storage_object_id && r.storage_bucket && r.verified_object_key) || (r.content_sha256 && r.s3_key.includes(".verified/"))),
          storageKey: actor.internalRole === "super_admin" ? r.s3_key : null,
          storageProvider: actor.internalRole === "super_admin" ? r.storage_provider : null,
          storageBucket: actor.internalRole === "super_admin" ? r.storage_bucket : null,
          storageObjectId: actor.internalRole === "super_admin" ? r.storage_object_id : null,
          verifiedObjectKey: actor.internalRole === "super_admin" ? r.verified_object_key : null,
          storageVerifiedAt: actor.internalRole === "super_admin" && r.storage_verified_at
            ? (r.storage_verified_at instanceof Date ? r.storage_verified_at.toISOString() : String(r.storage_verified_at))
            : null,
        };
      }),
        ...unmappedObjects.map((orphan) => ({
          id: `unmapped:${orphan.id}`,
          kind: "unmapped_storage_object",
          fileName: orphan.relative_path.split("/").pop() || "Unmapped storage object",
          contentType: null,
          byteSize: Number(orphan.byte_size),
          checksum: buyer ? null : orphan.sha256,
          createdBy: null,
          createdAt: orphan.verified_at instanceof Date ? orphan.verified_at.toISOString() : String(orphan.verified_at),
          storageState: "VERIFIED_DIT_OBJECT",
          restoreState: "NOT_LINKED",
          verified: false,
          associationStatus: "UNMAPPED",
          versionNumber: 0,
          lineageRootAssetId: null,
          supersedesAssetId: null,
          replacementReason: null,
          hasOciProvenance: true,
          storageKey: actor.internalRole === "super_admin" ? orphan.object_key : null,
          storageProvider: null,
          storageBucket: null,
          storageObjectId: actor.internalRole === "super_admin" ? orphan.id : null,
          verifiedObjectKey: actor.internalRole === "super_admin" ? orphan.object_key : null,
          storageVerifiedAt: orphan.verified_at instanceof Date ? orphan.verified_at.toISOString() : String(orphan.verified_at),
        })),
      ],
      nextCursor: rows.length > data.pageSize || unmappedObjects.length > data.pageSize ? String(offset + data.pageSize) : null,
      pageSize: data.pageSize,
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

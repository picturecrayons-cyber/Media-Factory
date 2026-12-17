import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { ditManifestDigest, ditManifestTotals, normalizeDitFiles } from "./dit-manifest";
import { rewriteBridgeHlsPlaylist } from "./hls-package";
const loadDitOciStorage = createServerOnlyFn(async () => {
  const [{ bridgeEnv }, storage] = await Promise.all([
    import("./env"),
    import("./oci-object-storage.server"),
  ]);
  return { bridgeEnv, ...storage };
});

const manifestFile = z.object({
  relativePath: z.string().min(1).max(1024),
  byteSize: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
});
const manifestInput = z.object({
  root: z.string().min(1).max(1000).optional(),
  files: z.array(manifestFile).min(1).max(10000),
});
const copyType = z.enum(["PRIMARY", "RECOVERY"]);
const createInput = z.object({
  titleId: z.string().min(8).max(160),
  cameraUnit: z.enum(["A", "B", "C"]),
  cameraLabel: z.string().trim().min(1).max(160),
  cardLabel: z.string().trim().min(1).max(120),
  shootDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceVolume: z.string().trim().min(1).max(160),
  sourceRoot: z.string().trim().min(1).max(1000),
  manifest: manifestInput,
});
const copyInput = z.object({
  sessionId: z.string().uuid(),
  copyType,
  copyRoot: z.string().trim().min(1).max(1000),
  manifest: manifestInput,
});
const uploadFileInput = z.object({
  sessionId: z.string().uuid(),
  relativePath: z.string().trim().min(1).max(1024),
});
const verifyFileInput = z.object({
  sessionId: z.string().uuid(),
  relativePath: z.string().trim().min(1).max(1024),
});
const signoffInput = z.object({
  sessionId: z.string().uuid(),
  signoffNote: z.string().trim().min(8).max(2000),
  folderStructurePreserved: z.literal(true),
  originalFilenamesPreserved: z.literal(true),
  cameraCardRetained: z.literal(true),
});

const hlsPackageResourceInput = z.object({
  resourceId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  resourceKind: z.enum(["MANIFEST", "SEGMENT"]),
  relativePath: z.string().trim().min(1).max(1024),
  contentType: z.enum([
    "application/vnd.apple.mpegurl", "application/x-mpegurl", "audio/mpegurl",
    "video/mp2t", "video/mp4", "application/octet-stream",
  ]),
  byteSize: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  isEntrypoint: z.boolean().optional().default(false),
});
const createHlsPackageInput = z.object({
  titleId: z.string().min(8).max(160),
  resources: z.array(hlsPackageResourceInput).min(2).max(5000),
}).superRefine((data, ctx) => {
  const entrypoints = data.resources.filter((resource) => resource.isEntrypoint);
  if (entrypoints.length !== 1 || entrypoints[0]?.resourceId !== "master" || entrypoints[0]?.resourceKind !== "MANIFEST") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Exactly one master HLS manifest entrypoint is required", path: ["resources"] });
  }
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const [index, resource] of data.resources.entries()) {
    if (resource.relativePath.startsWith("/") || resource.relativePath.includes("\\") ||
        resource.relativePath.includes("?") || resource.relativePath.includes("#") ||
        resource.relativePath.split("/").some((part) => !part || part === "." || part === "..")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "HLS resource paths must be package-relative and cannot traverse folders", path: ["resources", index, "relativePath"] });
    }
    if (ids.has(resource.resourceId) || paths.has(resource.relativePath)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "HLS resource IDs and package paths must be unique", path: ["resources", index] });
    }
    ids.add(resource.resourceId);
    paths.add(resource.relativePath);
    const manifestType = ["application/vnd.apple.mpegurl", "application/x-mpegurl", "audio/mpegurl"].includes(resource.contentType);
    if ((resource.resourceKind === "MANIFEST") !== manifestType) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Manifest and segment content types must match the resource kind", path: ["resources", index, "contentType"] });
    }
    if (resource.isEntrypoint !== (resource.resourceId === "master")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "The reserved master ID is only valid for the entrypoint manifest", path: ["resources", index, "resourceId"] });
    }
  }
});
const hlsResourceActionInput = z.object({
  packageId: z.string().uuid(),
  resourceId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});
const hlsPackageActionInput = z.object({ packageId: z.string().uuid() });
const revokeHlsPackageInput = z.object({
  packageId: z.string().uuid(),
  reason: z.string().trim().min(12).max(1000),
});


type DitRoleRow = { membership_role: string };
type SessionRow = {
  id: string;
  title_id: string;
  organization_id: string;
  camera_unit: string;
  camera_label: string;
  card_label: string;
  shoot_date: string;
  source_volume: string;
  source_root: string;
  source_manifest_sha256: string;
  source_file_count: number;
  source_total_bytes: number;
  status: string;
  signoff_note: string | null;
  created_at: string | Date;
  signed_off_at: string | Date | null;
};

async function requireDitOperator(userId: string) {
  const actor = await requireVerifiedActor(userId);
  if (actor.accountType !== "studio" || actor.internalRole || !actor.organizationId) {
    throw new Error("Verified Studio organization access is required for DIT operations");
  }
  const sql = await getSql();
  const roles = await sql<DitRoleRow>`
    select membership_role
    from bridge_organization_memberships
    where organization_id = ${actor.organizationId}
      and user_id = ${actor.userId}
      and status = 'active'
    limit 1
  `;
  if (!roles[0] || !["owner", "admin", "producer", "dit"].includes(roles[0].membership_role)) {
    throw new Error("An active Studio owner, admin, producer or DIT membership is required");
  }
  return actor;
}

async function requireStudioTitle(sql: Awaited<ReturnType<typeof getSql>>, titleId: string, organizationId: string) {
  const rows = await sql<{ id: string; name: string }>`
    select id, name
    from bridge_titles
    where id = ${titleId}
      and owner_account_type = 'studio'
      and (
        owner_organization_id = ${organizationId}
        or (
          owner_organization_id is null
          and exists (
            select 1 from bridge_profiles owner_profile
            where owner_profile.user_id = bridge_titles.owner_user_id
              and owner_profile.account_type = 'studio'
              and owner_profile.organization_id = ${organizationId}
          )
        )
      )
      and submission_type = 'finished_film'
      and merged_into_title_id is null
    limit 1
  `;
  if (!rows[0]) throw new Error("Finished film was not found in the active Studio organization");
  return rows[0];
}

async function requireSession(sql: Awaited<ReturnType<typeof getSql>>, sessionId: string, organizationId: string) {
  const rows = await sql<SessionRow>`
    select id, title_id, organization_id, camera_unit, camera_label, card_label, shoot_date,
      source_volume, source_root, source_manifest_sha256, source_file_count, source_total_bytes,
      status, signoff_note, created_at, signed_off_at
    from bridge_dit_ingest_sessions
    where id = ${sessionId}::uuid and organization_id = ${organizationId}
    limit 1
  `;
  if (!rows[0]) throw new Error("DIT ingest session was not found");
  return rows[0];
}

function audit(tx: Parameters<Parameters<Awaited<ReturnType<typeof getSql>>["transaction"]>[0]>[0], userId: string, action: string, entityId: string, metadata: object) {
  return tx`
    insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    values (${userId}, ${action}, 'bridge_dit_ingest_session', ${entityId}, ${JSON.stringify(metadata)})
  `;
}

export const getDitWorkspace = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const titles = await sql<{ id: string; name: string; status: string; year: number | null }>`
      select id, name, status, year
      from bridge_titles
      where owner_account_type = 'studio'
        and (
        owner_organization_id = ${actor.organizationId}
        or (
          owner_organization_id is null
          and exists (
            select 1 from bridge_profiles owner_profile
            where owner_profile.user_id = bridge_titles.owner_user_id
              and owner_profile.account_type = 'studio'
              and owner_profile.organization_id = ${actor.organizationId}
          )
        )
      )
        and submission_type = 'finished_film'
        and merged_into_title_id is null
      order by updated_at desc
      limit 200
    `;
    const sessions = await sql<SessionRow>`
      select s.id, s.title_id, s.organization_id, s.camera_unit, s.camera_label, s.card_label,
        s.shoot_date::text as shoot_date, s.source_volume, s.source_root,
        s.source_manifest_sha256, s.source_file_count, s.source_total_bytes, s.status,
        s.signoff_note, s.created_at, s.signed_off_at
      from bridge_dit_ingest_sessions s
      where s.organization_id = ${actor.organizationId}
      order by s.created_at desc
      limit 50
    `;
    const ids = sessions.map((session) => session.id);
    const copies = ids.length
      ? await sql<{
          id: string; session_id: string; copy_type: string; copy_root: string;
          manifest_sha256: string; file_count: number; total_bytes: number;
          verified: boolean; created_at: string | Date;
        }>`
          select id, session_id, copy_type, copy_root, manifest_sha256, file_count,
            total_bytes, verified, created_at
          from bridge_dit_copy_verifications
          where session_id = any(${ids}::uuid[])
          order by created_at desc
        `
      : [];
    return {
      organizationId: actor.organizationId,
      titles,
      sessions: sessions.map((session) => ({
        ...session,
        sourceFileCount: Number(session.source_file_count),
        sourceTotalBytes: Number(session.source_total_bytes),
        createdAt: session.created_at instanceof Date ? session.created_at.toISOString() : String(session.created_at),
        signedOffAt: session.signed_off_at ? String(session.signed_off_at) : null,
        copies: copies.filter((copy) => copy.session_id === session.id).map((copy) => ({
          id: copy.id,
          copyType: copy.copy_type as "PRIMARY" | "RECOVERY",
          copyRoot: copy.copy_root,
          manifestSha256: copy.manifest_sha256,
          fileCount: Number(copy.file_count),
          totalBytes: Number(copy.total_bytes),
          verified: Boolean(copy.verified),
          createdAt: copy.created_at instanceof Date ? copy.created_at.toISOString() : String(copy.created_at),
        })),
      })),
    };
  });

export const createDitIngestSession = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const title = await requireStudioTitle(sql, data.titleId, actor.organizationId!);
    const files = normalizeDitFiles(data.manifest.files);
    const digest = ditManifestDigest(files);
    const totals = ditManifestTotals(files);
    const id = randomUUID();

    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_dit_ingest_sessions (
          id, title_id, organization_id, created_by, camera_unit, camera_label, card_label,
          shoot_date, source_volume, source_root, source_manifest_sha256, source_file_count,
          source_total_bytes, status
        ) values (
          ${id}::uuid, ${title.id}, ${actor.organizationId}, ${actor.userId},
          ${data.cameraUnit}, ${data.cameraLabel}, ${data.cardLabel}, ${data.shootDate},
          ${data.sourceVolume}, ${data.sourceRoot}, ${digest}, ${totals.fileCount},
          ${totals.totalBytes}, 'SOURCE_VERIFIED'
        )
      `;
      await tx`
        insert into bridge_dit_ingest_files (session_id, relative_path, byte_size, sha256)
        select ${id}::uuid, f.relative_path, f.byte_size, f.sha256
        from jsonb_to_recordset(${JSON.stringify(files.map((file) => ({ relative_path: file.relativePath, byte_size: file.byteSize, sha256: file.sha256 })))}::jsonb)
          as f(relative_path text, byte_size bigint, sha256 text)
      `;
      await audit(tx, actor.userId, "dit.source_manifest_registered", id, {
        titleId: title.id, fileCount: totals.fileCount, totalBytes: totals.totalBytes, manifestSha256: digest,
      });
    });
    return { sessionId: id, titleName: title.name, fileCount: totals.fileCount, totalBytes: totals.totalBytes, manifestSha256: digest };
  });

/** Issue a short-lived OCI upload URL for one manifest file in the Primary Vault. */
export const requestDitFileUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(uploadFileInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const session = await requireSession(sql, data.sessionId, actor.organizationId!);
    if (session.status === "SIGNED_OFF") throw new Error("A signed-off DIT session is locked");

    const { bridgeEnv, signUpload } = await loadDitOciStorage();
    const primaryBucket = bridgeEnv.ociBucket();
    const recoveryBucket = bridgeEnv.ociRecoveryBucket();
    if (!primaryBucket || !recoveryBucket) {
      throw new Error("DIT media transfer is disabled until OCI Primary and Recovery buckets are configured");
    }
    if (primaryBucket === recoveryBucket) {
      throw new Error("OCI Primary and Recovery Vault must use different buckets");
    }

    const manifestFiles = await sql<{ byte_size: number | string; sha256: string }>`
      select byte_size, sha256
      from bridge_dit_ingest_files
      where session_id = ${data.sessionId}::uuid and relative_path = ${data.relativePath}
      limit 1
    `;
    const manifestFile = manifestFiles[0];
    if (!manifestFile) throw new Error("File is not present in the registered camera-card manifest");

    const prior = await sql<{ status: string }>`
      select status from bridge_dit_storage_objects
      where session_id = ${data.sessionId}::uuid
        and relative_path = ${data.relativePath}
        and copy_type = 'PRIMARY'
      limit 1
    `;
    if (prior[0]?.status === "VERIFIED") {
      return { alreadyUploaded: true as const, relativePath: data.relativePath };
    }

    const objectKey = `bridge-dit/${actor.organizationId}/${data.sessionId}/PRIMARY/${data.relativePath}`;
    const signed = await signUpload({
      key: objectKey,
      contentType: "application/octet-stream",
      expiresIn: 3600,
      bucket: primaryBucket,
    });
    await sql`
      insert into bridge_dit_storage_objects (
        session_id, relative_path, copy_type, bucket_name, object_key,
        sha256, byte_size, status, created_by, updated_at
      ) values (
        ${data.sessionId}::uuid, ${data.relativePath}, 'PRIMARY', ${primaryBucket},
        ${objectKey}, ${manifestFile.sha256.toLowerCase()}, ${Number(manifestFile.byte_size)},
        'UPLOAD_PENDING', ${actor.userId}, now()
      )
      on conflict (session_id, relative_path, copy_type) do update set
        bucket_name = excluded.bucket_name,
        object_key = excluded.object_key,
        sha256 = excluded.sha256,
        byte_size = excluded.byte_size,
        etag = null,
        status = 'UPLOAD_PENDING',
        verified_at = null,
        created_by = excluded.created_by,
        updated_at = now()
    `;
    return { alreadyUploaded: false as const, relativePath: data.relativePath, upload: signed };
  });

/** Verify the uploaded Primary object from OCI, copy it to Recovery, and verify the bytes again. */
export const verifyDitFileUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verifyFileInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const session = await requireSession(sql, data.sessionId, actor.organizationId!);
    if (session.status === "SIGNED_OFF") throw new Error("A signed-off DIT session is locked");

    const { bridgeEnv, verifyObject, verifyObjectSha256, sealVerifiedObject } = await loadDitOciStorage();
    const primaryBucket = bridgeEnv.ociBucket();
    const recoveryBucket = bridgeEnv.ociRecoveryBucket();
    if (!primaryBucket || !recoveryBucket || primaryBucket === recoveryBucket) {
      throw new Error("Separate OCI Primary and Recovery buckets are required for DIT verification");
    }
    const rows = await sql<{
      object_key: string; sha256: string; byte_size: number | string; status: string;
    }>`
      select object_key, sha256, byte_size, status
      from bridge_dit_storage_objects
      where session_id = ${data.sessionId}::uuid
        and relative_path = ${data.relativePath}
        and copy_type = 'PRIMARY'
        and bucket_name = ${primaryBucket}
      limit 1
    `;
    const primary = rows[0];
    if (!primary) throw new Error("Primary upload has not been registered");
    if (primary.status === "VERIFIED") {
      return { verified: true as const, alreadyVerified: true as const, relativePath: data.relativePath };
    }

    const sourceMeta = await verifyObject(primary.object_key, "application/octet-stream", primaryBucket);
    if (sourceMeta.byteSize !== Number(primary.byte_size) || !sourceMeta.etag) {
      throw new Error("Primary OCI object size or ETag does not match the source manifest");
    }
    const sourceHash = await verifyObjectSha256(
      primary.object_key,
      primary.sha256,
      Number(primary.byte_size),
      primaryBucket,
    );
    const recoveryKey = `bridge-dit/${actor.organizationId}/${data.sessionId}/RECOVERY/${data.relativePath}`;
    await sealVerifiedObject(primary.object_key, recoveryKey, sourceMeta.etag, undefined, recoveryBucket);
    const recoveryMeta = await verifyObject(recoveryKey, "application/octet-stream", recoveryBucket);
    if (recoveryMeta.byteSize !== Number(primary.byte_size) || !recoveryMeta.etag) {
      throw new Error("Recovery OCI object size does not match the source manifest");
    }
    const recoveryHash = await verifyObjectSha256(
      recoveryKey,
      primary.sha256,
      Number(primary.byte_size),
      recoveryBucket,
    );
    if (sourceHash.sha256 !== recoveryHash.sha256) {
      throw new Error("Primary and Recovery OCI SHA-256 values differ");
    }

    await sql.transaction(async (tx) => {
      await tx`
        update bridge_dit_storage_objects
        set status = 'VERIFIED', etag = ${sourceMeta.etag}, verified_at = now(), updated_at = now()
        where session_id = ${data.sessionId}::uuid
          and relative_path = ${data.relativePath}
          and copy_type = 'PRIMARY'
          and bucket_name = ${primaryBucket}
      `;
      await tx`
        insert into bridge_dit_storage_objects (
          session_id, relative_path, copy_type, bucket_name, object_key,
          sha256, byte_size, etag, status, verified_at, created_by, updated_at
        ) values (
          ${data.sessionId}::uuid, ${data.relativePath}, 'RECOVERY', ${recoveryBucket},
          ${recoveryKey}, ${recoveryHash.sha256}, ${recoveryHash.byteSize},
          ${recoveryMeta.etag}, 'VERIFIED', now(), ${actor.userId}, now()
        )
        on conflict (session_id, relative_path, copy_type) do update set
          bucket_name = excluded.bucket_name,
          object_key = excluded.object_key,
          sha256 = excluded.sha256,
          byte_size = excluded.byte_size,
          etag = excluded.etag,
          status = 'VERIFIED',
          verified_at = now(),
          created_by = excluded.created_by,
          updated_at = now()
      `;
      await audit(tx, actor.userId, "dit.file_primary_recovery_verified", data.sessionId, {
        relativePath: data.relativePath,
        primaryBucket,
        recoveryBucket,
        byteSize: sourceHash.byteSize,
        sha256: sourceHash.sha256,
      });
    });
    return {
      verified: true as const,
      alreadyVerified: false as const,
      relativePath: data.relativePath,
      byteSize: sourceHash.byteSize,
      sha256: sourceHash.sha256,
      primaryBucket,
      recoveryBucket,
    };
  });

/** A copy manifest is accepted only when every file has matching server-verified OCI object evidence. */
export const recordDitCopyVerification = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(copyInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const session = await requireSession(sql, data.sessionId, actor.organizationId!);
    if (session.status === "SIGNED_OFF") throw new Error("A signed-off DIT session is locked");
    const files = normalizeDitFiles(data.manifest.files);
    const digest = ditManifestDigest(files);
    const totals = ditManifestTotals(files);
    const { bridgeEnv } = await loadDitOciStorage();
    const expectedBucket = data.copyType === "PRIMARY"
      ? bridgeEnv.ociBucket()
      : bridgeEnv.ociRecoveryBucket();
    if (!expectedBucket) throw new Error("The requested OCI vault is not configured");

    const evidence = await sql<{ count: number }>`
      select count(*)::int as count
      from bridge_dit_ingest_files f
      join bridge_dit_storage_objects o
        on o.session_id = f.session_id and o.relative_path = f.relative_path
      where f.session_id = ${data.sessionId}::uuid
        and o.copy_type = ${data.copyType}
        and o.bucket_name = ${expectedBucket}
        and o.status = 'VERIFIED'
        and o.sha256 = f.sha256
        and o.byte_size = f.byte_size
    `;
    const verified = digest === session.source_manifest_sha256
      && totals.fileCount === Number(session.source_file_count)
      && totals.totalBytes === Number(session.source_total_bytes)
      && Number(evidence[0]?.count ?? 0) === totals.fileCount;
    await sql.transaction(async (tx) => {
      await tx`
        insert into bridge_dit_copy_verifications (
          session_id, copy_type, copy_root, manifest_sha256, file_count, total_bytes, verified, created_by
        ) values (
          ${data.sessionId}::uuid, ${data.copyType}, ${data.copyRoot}, ${digest},
          ${totals.fileCount}, ${totals.totalBytes}, ${verified}, ${actor.userId}
        )
        on conflict (session_id, copy_type) do update set
          copy_root = excluded.copy_root,
          manifest_sha256 = excluded.manifest_sha256,
          file_count = excluded.file_count,
          total_bytes = excluded.total_bytes,
          verified = excluded.verified,
          created_by = excluded.created_by,
          created_at = now()
      `;
      const matches = await tx<{ count: number }>`
        select count(*)::int as count from bridge_dit_copy_verifications
        where session_id = ${data.sessionId}::uuid and verified = true
      `;
      await tx`
        update bridge_dit_ingest_sessions set status = ${Number(matches[0]?.count ?? 0) === 2 ? "READY_FOR_SIGNOFF" : "SOURCE_VERIFIED"},
          updated_at = now()
        where id = ${data.sessionId}::uuid and status <> 'SIGNED_OFF'
      `;
      await audit(tx, actor.userId, verified ? "dit.copy_verified" : "dit.copy_mismatch", data.sessionId, {
        copyType: data.copyType, fileCount: totals.fileCount, totalBytes: totals.totalBytes,
        manifestSha256: digest, verified, verifiedObjects: Number(evidence[0]?.count ?? 0),
      });
    });
    if (!verified) throw new Error("Copy verification is incomplete: every source file must exist in the configured OCI vault with matching size and SHA-256");
    return { verified, copyType: data.copyType, fileCount: totals.fileCount, totalBytes: totals.totalBytes, manifestSha256: digest };
  });

export const signOffDitIngestSession = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(signoffInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const rows = await tx<SessionRow>`
        select id, title_id, organization_id, created_by, camera_unit, camera_label, card_label,
          shoot_date::text as shoot_date, source_volume, source_root, source_manifest_sha256,
          source_file_count, source_total_bytes, status, signoff_note, created_at, signed_off_at
        from bridge_dit_ingest_sessions
        where id = ${data.sessionId}::uuid and organization_id = ${actor.organizationId}
        for update
      `;
      if (!rows[0]) throw new Error("DIT ingest session was not found");
      if (rows[0].status === "SIGNED_OFF") throw new Error("DIT ingest session is already signed off");
      const copies = await tx<{ copy_type: string; verified: boolean }>`
        select copy_type, verified from bridge_dit_copy_verifications
        where session_id = ${data.sessionId}::uuid
      `;
      const verifiedTypes = new Set(copies.filter((copy) => copy.verified).map((copy) => copy.copy_type));
      const { bridgeEnv } = await loadDitOciStorage();
      const primaryBucket = bridgeEnv.ociBucket();
      const recoveryBucket = bridgeEnv.ociRecoveryBucket();
      if (!primaryBucket || !recoveryBucket || primaryBucket === recoveryBucket) {
        throw new Error("Distinct OCI Primary and Recovery buckets are required before DIT sign-off");
      }
      const actualCopies = await tx<{ primary_count: number; recovery_count: number; source_count: number }>`
        select
          (select count(*)::int from bridge_dit_ingest_files f
            join bridge_dit_storage_objects o on o.session_id=f.session_id and o.relative_path=f.relative_path
            where f.session_id=${data.sessionId}::uuid and o.copy_type='PRIMARY'
              and o.bucket_name=${primaryBucket} and o.status='VERIFIED'
              and o.sha256=f.sha256 and o.byte_size=f.byte_size) as primary_count,
          (select count(*)::int from bridge_dit_ingest_files f
            join bridge_dit_storage_objects o on o.session_id=f.session_id and o.relative_path=f.relative_path
            where f.session_id=${data.sessionId}::uuid and o.copy_type='RECOVERY'
              and o.bucket_name=${recoveryBucket} and o.status='VERIFIED'
              and o.sha256=f.sha256 and o.byte_size=f.byte_size) as recovery_count,
          (select count(*)::int from bridge_dit_ingest_files f
            where f.session_id=${data.sessionId}::uuid) as source_count
      `;
      const evidence = actualCopies[0];
      const sourceCount = Number(evidence?.source_count ?? 0);
      if (!verifiedTypes.has("PRIMARY") || !verifiedTypes.has("RECOVERY") ||
          sourceCount === 0 ||
          Number(evidence?.primary_count ?? 0) !== sourceCount ||
          Number(evidence?.recovery_count ?? 0) !== sourceCount) {
        throw new Error("Sign-off is blocked until every source file has matching OCI Primary and Recovery objects verified by SHA-256");
      }
      await tx`
        update bridge_dit_ingest_sessions set status = 'SIGNED_OFF', signoff_note = ${data.signoffNote},
          signed_off_by = ${actor.userId}, signed_off_at = now(), updated_at = now()
        where id = ${data.sessionId}::uuid
      `;
      await audit(tx, actor.userId, "dit.ingest_signed_off", data.sessionId, {
        folderStructurePreserved: true,
        originalFilenamesPreserved: true,
        cameraCardRetained: true,
        primaryAndRecoveryVerified: true,
        note: data.signoffNote,
      });
    });
    return { sessionId: data.sessionId, status: "SIGNED_OFF" as const };
  });


async function requireHlsPackage(sql: Awaited<ReturnType<typeof getSql>>, packageId: string, organizationId: string) {
  const rows = await sql<{ id: string; title_id: string; package_version: number; status: string }>`
    select p.id, p.title_id, p.package_version, p.status
    from bridge_hls_packages p
    where p.id = ${packageId}::uuid
    limit 1
  `;
  if (!rows[0]) throw new Error("HLS package was not found");
  await requireStudioTitle(sql, rows[0].title_id, organizationId);
  return rows[0];
}

/** Register a versioned HLS package manifest; no OCI object is served until every file is verified in both vaults. */
export const createHlsPackageDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createHlsPackageInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const title = await requireStudioTitle(sql, data.titleId, actor.organizationId!);
    const files = normalizeDitFiles(data.resources.map((resource) => ({
      relativePath: resource.relativePath,
      byteSize: resource.byteSize,
      sha256: resource.sha256.toLowerCase(),
    })));
    const packageDigest = ditManifestDigest(files);
    const packageTotals = ditManifestTotals(files);
    const packageId = randomUUID();
    let packageVersion = 1;

    await sql.transaction(async (tx) => {
      await tx`select id from bridge_titles where id = ${title.id} for update`;
      const versions = await tx<{ next_version: number }>`
        select (coalesce(max(package_version), 0) + 1)::int as next_version
        from bridge_hls_packages where title_id = ${title.id}
      `;
      packageVersion = Number(versions[0]?.next_version ?? 1);
      await tx`
        insert into bridge_hls_packages (id, title_id, package_version, status, created_by)
        values (${packageId}::uuid, ${title.id}, ${packageVersion}, 'DRAFT', ${actor.userId})
      `;
      await tx`
        insert into bridge_hls_package_resources (
          package_id, title_id, resource_id, resource_kind, relative_path, content_type,
          byte_size, sha256, status, is_entrypoint, created_by
        )
        select ${packageId}::uuid, ${title.id}, r.resource_id, r.resource_kind, r.relative_path,
          r.content_type, r.byte_size, lower(r.sha256), 'UPLOAD_PENDING', r.is_entrypoint, ${actor.userId}
        from jsonb_to_recordset(${JSON.stringify(data.resources)}::jsonb) as r(
          resource_id text, resource_kind text, relative_path text, content_type text,
          byte_size bigint, sha256 text, is_entrypoint boolean
        )
      `;
      await audit(tx, actor.userId, "hls.package_draft_created", packageId, {
        titleId: title.id, packageVersion, resourceCount: packageTotals.fileCount,
        totalBytes: packageTotals.totalBytes, manifestSha256: packageDigest,
      });
    });
    return { packageId, packageVersion, resourceCount: packageTotals.fileCount, totalBytes: packageTotals.totalBytes };
  });

/** Issue a short-lived upload URL for one HLS package resource in the OCI Primary Vault. */
export const requestHlsPackageResourceUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(hlsResourceActionInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const pkg = await requireHlsPackage(sql, data.packageId, actor.organizationId!);
    if (pkg.status !== "DRAFT") throw new Error("Only a draft HLS package can accept uploads");
    const rows = await sql<{
      relative_path: string; content_type: string; status: string;
    }>`
      select relative_path, content_type, status
      from bridge_hls_package_resources
      where package_id = ${data.packageId}::uuid and resource_id = ${data.resourceId}
      limit 1
    `;
    const resource = rows[0];
    if (!resource) throw new Error("HLS package resource was not found");
    if (resource.status === "VERIFIED") return { alreadyUploaded: true as const, resourceId: data.resourceId };
    const { bridgeEnv, signUpload } = await loadDitOciStorage();
    const primaryBucket = bridgeEnv.ociBucket();
    const recoveryBucket = bridgeEnv.ociRecoveryBucket();
    if (!primaryBucket || !recoveryBucket || primaryBucket === recoveryBucket) {
      throw new Error("Distinct OCI Primary and Recovery buckets are required for HLS package uploads");
    }
    const objectKey = "bridge-hls/" + actor.organizationId + "/" + pkg.title_id + "/" + data.packageId + "/PRIMARY/" + resource.relative_path;
    const signed = await signUpload({ key: objectKey, contentType: resource.content_type, expiresIn: 3600, bucket: primaryBucket });
    await sql`
      update bridge_hls_package_resources
      set status = 'UPLOAD_PENDING', primary_bucket = ${primaryBucket}, primary_object_key = ${objectKey},
          primary_etag = null, primary_verified_at = null, recovery_bucket = null,
          recovery_object_key = null, recovery_etag = null, recovery_verified_at = null, updated_at = now()
      where package_id = ${data.packageId}::uuid and resource_id = ${data.resourceId}
    `;
    return { alreadyUploaded: false as const, resourceId: data.resourceId, upload: signed };
  });

/** Read back each HLS object from OCI Primary, copy to isolated Recovery and verify SHA-256 in both vaults. */
export const verifyHlsPackageResource = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(hlsResourceActionInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const pkg = await requireHlsPackage(sql, data.packageId, actor.organizationId!);
    if (pkg.status !== "DRAFT") throw new Error("Only a draft HLS package can be verified");
    const rows = await sql<{
      relative_path: string; content_type: string; byte_size: number | string; sha256: string;
      primary_bucket: string | null; primary_object_key: string | null; status: string;
    }>`
      select relative_path, content_type, byte_size, sha256, primary_bucket, primary_object_key, status
      from bridge_hls_package_resources
      where package_id = ${data.packageId}::uuid and resource_id = ${data.resourceId}
      limit 1
    `;
    const resource = rows[0];
    if (!resource) throw new Error("HLS package resource was not found");
    if (resource.status === "VERIFIED") return { verified: true as const, alreadyVerified: true as const };
    const { bridgeEnv, verifyObject, verifyObjectSha256, sealVerifiedObject } = await loadDitOciStorage();
    const primaryBucket = bridgeEnv.ociBucket();
    const recoveryBucket = bridgeEnv.ociRecoveryBucket();
    if (!primaryBucket || !recoveryBucket || primaryBucket === recoveryBucket ||
        resource.primary_bucket !== primaryBucket || !resource.primary_object_key) {
      throw new Error("HLS Primary and Recovery vault configuration or upload evidence is incomplete");
    }
    const primaryMeta = await verifyObject(resource.primary_object_key, resource.content_type, primaryBucket);
    if (primaryMeta.byteSize !== Number(resource.byte_size) || !primaryMeta.etag) {
      throw new Error("HLS Primary object size or ETag does not match its package manifest");
    }
    const primaryHash = await verifyObjectSha256(resource.primary_object_key, resource.sha256, Number(resource.byte_size), primaryBucket);
    const recoveryKey = "bridge-hls/" + actor.organizationId + "/" + pkg.title_id + "/" + data.packageId + "/RECOVERY/" + resource.relative_path;
    await sealVerifiedObject(resource.primary_object_key, recoveryKey, primaryMeta.etag, undefined, recoveryBucket);
    const recoveryMeta = await verifyObject(recoveryKey, resource.content_type, recoveryBucket);
    if (recoveryMeta.byteSize !== Number(resource.byte_size) || !recoveryMeta.etag) {
      throw new Error("HLS Recovery object size does not match its package manifest");
    }
    const recoveryHash = await verifyObjectSha256(recoveryKey, resource.sha256, Number(resource.byte_size), recoveryBucket);
    if (primaryHash.sha256 !== recoveryHash.sha256) throw new Error("HLS Primary and Recovery SHA-256 values differ");

    await sql.transaction(async (tx) => {
      await tx`
        update bridge_hls_package_resources
        set status = 'VERIFIED', primary_etag = ${primaryMeta.etag}, primary_verified_at = now(),
            recovery_bucket = ${recoveryBucket}, recovery_object_key = ${recoveryKey},
            recovery_etag = ${recoveryMeta.etag}, recovery_verified_at = now(), updated_at = now()
        where package_id = ${data.packageId}::uuid and resource_id = ${data.resourceId}
      `;
      await audit(tx, actor.userId, "hls.package_resource_verified", data.packageId, {
        resourceId: data.resourceId, relativePath: resource.relative_path,
        primaryBucket, recoveryBucket, byteSize: primaryHash.byteSize, sha256: primaryHash.sha256,
      });
    });
    return { verified: true as const, alreadyVerified: false as const, resourceId: data.resourceId, byteSize: primaryHash.byteSize, sha256: primaryHash.sha256 };
  });

/** Validate the complete HLS playlist/resource graph before marking the package READY. */
export const finalizeHlsPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(hlsPackageActionInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireDitOperator(context.userId);
    const sql = await getSql();
    const pkg = await requireHlsPackage(sql, data.packageId, actor.organizationId!);
    if (pkg.status !== "DRAFT") throw new Error("Only a draft HLS package can be finalized");
    const resources = await sql<{
      resource_id: string; resource_kind: "MANIFEST" | "SEGMENT"; relative_path: string;
      content_type: string; byte_size: number | string; sha256: string;
      primary_bucket: string; primary_object_key: string; status: string;
    }>`
      select resource_id, resource_kind, relative_path, content_type, byte_size, sha256,
        primary_bucket, primary_object_key, status
      from bridge_hls_package_resources
      where package_id = ${data.packageId}::uuid
      order by relative_path
    `;
    if (resources.length < 2 || resources.some((resource) => resource.status !== "VERIFIED")) {
      throw new Error("Every HLS manifest and segment must be verified in Primary and Recovery before finalization");
    }
    const master = resources.find((resource) => resource.resource_id === "master" && resource.resource_kind === "MANIFEST");
    if (!master) throw new Error("HLS master manifest is missing");
    const { fetchObjectResponse } = await loadDitOciStorage();
    const registeredResources = resources.filter((resource) => resource.resource_id !== "master").map((resource) => ({
      resourceId: resource.resource_id, relativePath: resource.relative_path, resourceKind: resource.resource_kind,
    }));
    for (const manifest of resources.filter((resource) => resource.resource_kind === "MANIFEST")) {
      if (!manifest.primary_object_key || !manifest.primary_bucket) {
        throw new Error("A verified HLS manifest is missing its Primary Vault object mapping");
      }
      const response = await fetchObjectResponse(manifest.primary_object_key, manifest.primary_bucket);
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error("An HLS manifest could not be read from OCI Primary: " + manifest.relative_path);
      }
      const playlist = await response.text();
      rewriteBridgeHlsPlaylist(playlist, manifest.relative_path, registeredResources.filter((resource) => resource.resourceId !== manifest.resource_id));
    }
    const files = normalizeDitFiles(resources.map((resource) => ({
      relativePath: resource.relative_path, byteSize: Number(resource.byte_size), sha256: resource.sha256,
    })));
    const digest = ditManifestDigest(files);
    const totals = ditManifestTotals(files);
    await sql.transaction(async (tx) => {
      await tx`
        update bridge_hls_packages
        set status = 'READY', manifest_sha256 = ${digest}, resource_count = ${totals.fileCount},
            total_bytes = ${totals.totalBytes}, ready_by = ${actor.userId}, ready_at = now()
        where id = ${data.packageId}::uuid and status = 'DRAFT'
      `;
      await audit(tx, actor.userId, "hls.package_ready", data.packageId, {
        titleId: pkg.title_id, packageVersion: pkg.package_version,
        resourceCount: totals.fileCount, totalBytes: totals.totalBytes, manifestSha256: digest,
      });
    });
    return { packageId: data.packageId, status: "READY" as const, resourceCount: totals.fileCount, totalBytes: totals.totalBytes, manifestSha256: digest };
  });


/**
 * Emergency stop for a published HLS package. Only a verified Super Admin
 * with the explicit loop.revoke permission may invoke this action.
 * The database trigger enforces the one-way READY -> REVOKED transition.
 */
export const revokeHlsPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(revokeHlsPackageInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "loop.revoke");
    if (actor.internalRole !== "super_admin") {
      throw new Error("Super Admin access is required for emergency HLS revocation");
    }

    const sql = await getSql();
    return await sql.transaction(async (tx) => {
      const packages = await tx<{
        id: string;
        title_id: string;
        status: string;
        package_version: number;
      }>`
        select id, title_id, status, package_version
        from bridge_hls_packages
        where id = ${data.packageId}::uuid
        for update
      `;
      const pkg = packages[0];
      if (!pkg) throw new Error("HLS package was not found");
      if (pkg.status === "REVOKED") {
        return { packageId: pkg.id, status: "REVOKED" as const, alreadyRevoked: true as const };
      }
      if (pkg.status !== "READY") {
        throw new Error("Only a READY HLS package can be emergency-revoked");
      }

      const revoked = await tx<{ id: string }>`
        update bridge_hls_packages
        set status = 'REVOKED', revoked_at = now(), revoked_by = ${actor.userId},
            revocation_reason = ${data.reason}
        where id = ${data.packageId}::uuid and status = 'READY'
        returning id
      `;
      if (!revoked[0]) throw new Error("HLS package state changed; revocation was not applied");

      await tx`
        insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        values (
          ${actor.userId}, 'hls.package_emergency_revoked', 'bridge_hls_package',
          ${data.packageId},
          ${JSON.stringify({
            titleId: pkg.title_id,
            packageVersion: pkg.package_version,
            reason: data.reason,
            previousStatus: "READY",
            newStatus: "REVOKED",
          })}::jsonb
        )
      `;
      return { packageId: pkg.id, status: "REVOKED" as const, alreadyRevoked: false as const };
    });
  });

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  randomUUID,
} from "node:crypto";
import { bridgeEnv } from "./env.ts";
import { toLatin1 } from "./latin1.ts";
import { multipartTargetAllowed } from "./multipart-upload.ts";

type OciConfig = {
  tenancy: string;
  user: string;
  fingerprint: string;
  privateKey: string;
  region: string;
  bucket: string;
  namespace?: string;
};

function normalizePrivateKey(value: string) {
  let normalized = value.trim();

  // Vercel/CI secrets can arrive as escaped newlines or as a JSON-quoted string.
  // Accept both without relaxing the crypto parser or silently repairing arbitrary text.
  if (normalized.startsWith('"') && normalized.endsWith('"')) {
    try {
      const parsed = JSON.parse(normalized);
      if (typeof parsed === "string") normalized = parsed;
    } catch {
      // Leave the value untouched; createPrivateKey will fail closed below.
    }
  }

  normalized = normalized.replaceAll("\\r\\n", "\n");
  normalized = normalized.replaceAll("\\n", "\n");
  normalized = normalized.replace(/^\\uFEFF/, "");
  normalized = normalized.replace(/^\uFEFF/, "");

  if (
    !/\bBEGIN\s+PRIVATE\s+KEY\b/.test(normalized) &&
    !normalized.includes("BEGIN RSA PRIVATE KEY")
  ) {
    throw new Error("OCI private key must be PEM encoded");
  }

  return normalized;
}

function derivedFingerprint(privateKey: string) {
  const key = createPrivateKey(normalizePrivateKey(privateKey));
  const publicDer = createPublicKey(key).export({ type: "spki", format: "der" });
  return createHash("md5")
    .update(publicDer)
    .digest("hex")
    .match(/.{1,2}/g)!
    .join(":");
}

function config(): OciConfig {
  const tenancy = bridgeEnv.ociTenancyOcid();
  const user = bridgeEnv.ociUserOcid();
  const privateKey = bridgeEnv.ociPrivateKey();
  const region = bridgeEnv.ociRegion();
  const bucket = bridgeEnv.ociBucket();
  if (!tenancy || !user || !privateKey || !region || !bucket) {
    throw new Error("OCI Object Storage is not fully configured");
  }
  return {
    tenancy,
    user,
    privateKey: normalizePrivateKey(privateKey),
    fingerprint: bridgeEnv.ociFingerprint() || derivedFingerprint(privateKey),
    region,
    bucket,
    namespace: bridgeEnv.ociNamespace(),
  };
}

function endpoint(region: string) {
  return `https://objectstorage.${region}.oraclecloud.com`;
}

function encodedObjectName(key: string) {
  return encodeURIComponent(key);
}

function sha256Body(body: string | Uint8Array) {
  return createHash("sha256").update(body).digest("base64");
}

function signHeaders(opts: {
  cfg: OciConfig;
  method: string;
  url: URL;
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
}) {
  const method = opts.method.toLowerCase();
  const date = new Date().toUTCString();
  const host = opts.url.host;
  const requestTarget = `${method} ${opts.url.pathname}${opts.url.search}`;
  const lines = [`(request-target): ${requestTarget}`, `host: ${host}`, `date: ${date}`];
  const signedHeaders = ["(request-target)", "host", "date"];
  const headers: Record<string, string> = { host, date };
  for (const [rawName, value] of Object.entries(opts.headers ?? {})) {
    const name = rawName.toLowerCase();
    if (!/^[a-z0-9-]+$/.test(name) || /[\r\n]/.test(value)) {
      throw new Error("OCI request contains an invalid signed header");
    }
    headers[name] = value;
    lines.push(`${name}: ${value}`);
    signedHeaders.push(name);
  }

  if (opts.body !== undefined) {
    const contentType = opts.contentType || "application/json";
    const contentLength = Buffer.byteLength(opts.body).toString();
    const digest = sha256Body(opts.body);
    headers["x-content-sha256"] = digest;
    headers["content-type"] = contentType;
    headers["content-length"] = contentLength;
    lines.push(
      `x-content-sha256: ${digest}`,
      `content-type: ${contentType}`,
      `content-length: ${contentLength}`,
    );
    signedHeaders.push("x-content-sha256", "content-type", "content-length");
  }

  const signer = createSign("RSA-SHA256");
  signer.update(lines.join("\n"));
  signer.end();
  const signature = signer.sign(opts.cfg.privateKey, "base64");
  headers.authorization =
    `Signature version="1",keyId="${opts.cfg.tenancy}/${opts.cfg.user}/${opts.cfg.fingerprint}",` +
    `algorithm="rsa-sha256",headers="${signedHeaders.join(" ")}",signature="${signature}"`;
  return headers;
}

async function signedFetch(opts: {
  cfg: OciConfig;
  method: "GET" | "HEAD" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  timeoutMs?: number;
  headers?: Record<string, string>;
}) {
  const url = new URL(opts.path, endpoint(opts.cfg.region));
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers = signHeaders({
    cfg: opts.cfg,
    method: opts.method,
    url,
    body,
    contentType: body === undefined ? undefined : "application/json",
    headers: opts.headers,
  });
  const safeHeaders = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [toLatin1(key), toLatin1(value)]),
  );
  // Fail closed when OCI signing/namespace/PAR requests stall. The caller receives
  // a bounded error instead of leaving the browser upload UI in "Preparing…" forever.
  return fetch(url, {
    method: opts.method,
    headers: safeHeaders,
    body,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
}

async function resolveNamespace(cfg: OciConfig) {
  if (cfg.namespace) return cfg.namespace;
  const res = await signedFetch({ cfg, method: "GET", path: "/n/" });
  if (!res.ok) throw new Error(`OCI namespace lookup failed (${res.status})`);
  const ns = (await res.text()).replaceAll('"', "").trim();
  if (!ns) throw new Error("OCI Object Storage namespace is empty");
  return ns;
}

async function createPar(opts: {
  key: string;
  accessType: "ObjectWrite" | "ObjectRead";
  expiresIn: number;
  bucket?: string;
}) {
  const cfg = config();
  const targetBucket = opts.bucket?.trim() || cfg.bucket;
  const namespace = await resolveNamespace(cfg);
  const timeExpires = new Date(Date.now() + opts.expiresIn * 1000).toISOString();
  const body = {
    name: `bridge-${opts.accessType.toLowerCase()}-${Date.now()}`,
    accessType: opts.accessType,
    objectName: opts.key,
    timeExpires,
  };
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(targetBucket)}/p/`;
  const res = await signedFetch({ cfg, method: "POST", path, body });
  if (!res.ok) throw new Error(`OCI pre-authenticated request failed (${res.status})`);
  const parsed = (await res.json()) as { accessUri?: string };
  if (!parsed.accessUri) throw new Error("OCI pre-authenticated request returned no access URI");
  return {
    url: new URL(parsed.accessUri, endpoint(cfg.region)).toString(),
    bucket: targetBucket,
    namespace,
  };
}

export async function signUpload(opts: { key: string; contentType: string; expiresIn?: number; bucket?: string }) {
  const signed = await createPar({
    key: opts.key,
    accessType: "ObjectWrite",
    expiresIn: opts.expiresIn ?? 900,
    bucket: opts.bucket,
  });
  return { url: signed.url, key: opts.key, bucket: signed.bucket, method: "PUT" as const };
}

export async function beginMultipartUpload(opts: { key: string; contentType: string; expiresIn: number }) {
  const cfg = config();
  const signed = await createPar({
    key: opts.key,
    accessType: "ObjectWrite",
    expiresIn: opts.expiresIn,
  });
  const res = await fetch(signed.url, {
    method: "PUT",
    headers: { "opc-multipart": "true", "content-type": opts.contentType },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`OCI multipart start failed (${res.status})`);
  const parsed = (await res.json()) as { uploadId?: string; accessUri?: string };
  if (!parsed.uploadId || !parsed.accessUri) throw new Error("OCI multipart start returned no upload");
  const partBaseUrl = new URL(parsed.accessUri, endpoint(cfg.region)).toString();
  if (!multipartTargetAllowed(partBaseUrl, cfg.region, opts.key)) {
    throw new Error("OCI multipart target did not match the asset");
  }
  return { uploadId: parsed.uploadId, partBaseUrl };
}

async function authorizedMultipart(partBaseUrl: string, objectKey: string, method: "POST" | "DELETE") {
  const cfg = config();
  if (!multipartTargetAllowed(partBaseUrl, cfg.region, objectKey)) {
    throw new Error("Multipart upload target is not the asset being confirmed");
  }
  return fetch(partBaseUrl, { method, redirect: "error", signal: AbortSignal.timeout(30_000) });
}

export async function commitMultipartUpload(partBaseUrl: string, objectKey: string) {
  const res = await authorizedMultipart(partBaseUrl, objectKey, "POST");
  if (!res.ok && res.status !== 409) throw new Error(`OCI multipart commit failed (${res.status})`);
}

export async function abortMultipartUpload(partBaseUrl: string, objectKey: string) {
  const res = await authorizedMultipart(partBaseUrl, objectKey, "DELETE");
  if (!res.ok && res.status !== 404) throw new Error(`OCI multipart cancel failed (${res.status})`);
}

export async function signDownload(opts: { key: string; expiresIn?: number; bucket?: string }) {
  const signed = await createPar({
    key: opts.key,
    accessType: "ObjectRead",
    expiresIn: opts.expiresIn ?? 300,
    bucket: opts.bucket,
  });
  return { url: signed.url, key: opts.key, bucket: signed.bucket, method: "GET" as const };
}

export async function verifyObject(key: string, expectedContentType?: string | null, bucket?: string) {
  const cfg = config();
  const targetBucket = bucket?.trim() || cfg.bucket;
  const namespace = await resolveNamespace(cfg);
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(targetBucket)}/o/${encodedObjectName(key)}`;
  const res = await signedFetch({ cfg, method: "HEAD", path });
  if (!res.ok) throw new Error(`OCI object verification failed (${res.status})`);
  const contentLength = Number(res.headers.get("content-length") || 0);
  const contentType = res.headers.get("content-type");
  if (expectedContentType && contentType !== expectedContentType) {
    throw new Error(`OCI object content type mismatch: expected ${expectedContentType}, received ${contentType || "missing"}`);
  }
  if (!Number.isSafeInteger(contentLength) || contentLength < 0) throw new Error("Uploaded object has an invalid size");
  return {
    byteSize: contentLength,
    contentType,
    etag: res.headers.get("etag")?.replaceAll('"', "") ?? null,
    versionId: res.headers.get("version-id") ?? null,
  };
}

export class OciCopyInProgressError extends Error {
  readonly code = "OCI_COPY_IN_PROGRESS";
  readonly workRequestId: string;
  readonly lastStatus: string;
  constructor(workRequestId: string, lastStatus: string) {
    super(`OCI copy still in progress (last status: ${lastStatus})`);
    this.name = "OciCopyInProgressError";
    this.workRequestId = workRequestId;
    this.lastStatus = lastStatus;
  }
}

async function pollWorkRequest(
  cfg: OciConfig,
  workRequestId: string,
  opts?: { propagationGracePeriodMs?: number; pollIntervalMs?: number; timeoutMs?: number },
) {
  const url = new URL(`/workRequests/${encodeURIComponent(workRequestId)}`, endpoint(cfg.region));
  const startTime = Date.now();
  const deadline = startTime + (opts?.timeoutMs ?? 45_000);
  const propagationGraceMs = opts?.propagationGracePeriodMs ?? 10_000;
  const pollIntervalMs = opts?.pollIntervalMs ?? 1_000;
  let lastStatus = "unknown";

  while (Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    const headers = signHeaders({ cfg, method: "GET", url });
    let res: Response;
    try {
      res = await fetch(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(Math.min(8_000, Math.max(1, remainingMs))),
      });
    } catch {
      throw new Error(`OCI copy work-request lookup timed out (last status: ${lastStatus})`);
    }

    if (!res.ok) {
      if (res.status === 404) {
        lastStatus = "not_yet_visible (404)";
        const elapsed = Date.now() - startTime;
        if (elapsed >= propagationGraceMs) {
          throw new Error(`OCI copy work-request lookup failed (404) (last status: ${lastStatus})`);
        }
      } else {
        throw new Error(`OCI copy work-request lookup failed (${res.status}) (last status: ${lastStatus})`);
      }
    } else {
      const body = (await res.json()) as { status?: string };
      lastStatus = body.status || "unknown";
      // OCI responses can report a terminal successful copy as COMPLETED.
      // Treat either success label as completion of the work request, then still
      // verify the destination object with HEAD below before Bridge marks it Ready.
      if (lastStatus === "SUCCEEDED" || lastStatus === "COMPLETED") return;
      if (lastStatus === "FAILED" || lastStatus === "CANCELED") {
        throw new Error(`OCI object copy ${lastStatus.toLowerCase()}`);
      }
    }

    const remainingAfterPoll = deadline - Date.now();
    if (remainingAfterPoll > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remainingAfterPoll)));
    }
  }
  // Large files (multi-GB trailers/masters) legitimately copy for longer than
  // one request window. Report pending, not failure: the caller retries the
  // idempotent confirmation until the sealed copy is verified.
  throw new OciCopyInProgressError(workRequestId, lastStatus);
}

/** Copy a verified upload into an immutable destination key. */
export async function sealVerifiedObject(
  sourceKey: string,
  destinationKey: string,
  expectedEtag: string,
  pollOpts?: { propagationGracePeriodMs?: number; pollIntervalMs?: number; timeoutMs?: number; onWorkRequestId?: (id: string) => void },
  destinationBucket?: string,
) {
  const cfg = config();
  const targetBucket = destinationBucket?.trim() || cfg.bucket;
  const namespace = await resolveNamespace(cfg);
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(cfg.bucket)}/actions/copyObject`;
  const res = await signedFetch({
    cfg,
    method: "POST",
    path,
    body: {
      sourceObjectName: sourceKey,
      sourceObjectIfMatch: expectedEtag,
      destinationRegion: cfg.region,
      destinationNamespace: namespace,
      destinationBucket: targetBucket,
      destinationObjectName: destinationKey,
    },
  });
  if (res.status !== 202 && !res.ok) throw new Error(`OCI object copy failed (${res.status})`);
  const workRequestId = res.headers.get("opc-work-request-id");
  if (workRequestId) {
    pollOpts?.onWorkRequestId?.(workRequestId);
    await pollWorkRequest(cfg, workRequestId, pollOpts);
  }
  return verifyObject(destinationKey, undefined, targetBucket);
}

/** Stream an OCI object and verify its exact byte length and SHA-256 digest. */
export async function verifyObjectSha256(
  key: string,
  expectedSha256: string,
  expectedByteSize: number,
  bucket?: string,
) {
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256)) {
    throw new Error("Expected SHA-256 must be a 64-character hexadecimal digest");
  }
  if (!Number.isSafeInteger(expectedByteSize) || expectedByteSize < 0) {
    throw new Error("Expected byte size must be a non-negative safe integer");
  }
  const cfg = config();
  const targetBucket = bucket?.trim() || cfg.bucket;
  const namespace = await resolveNamespace(cfg);
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(targetBucket)}/o/${encodedObjectName(key)}`;
  const res = await signedFetch({ cfg, method: "GET", path });
  if (!res.ok || !res.body) throw new Error(`OCI object download for checksum failed (${res.status})`);
  const declaredSize = Number(res.headers.get("content-length") || 0);
  if (declaredSize !== expectedByteSize) {
    await res.body.cancel();
    throw new Error(`OCI object size mismatch: expected ${expectedByteSize}, received ${declaredSize}`);
  }
  const hash = createHash("sha256");
  const reader = res.body.getReader();
  let byteSize = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteSize += value.byteLength;
      if (byteSize > expectedByteSize) {
        await reader.cancel();
        throw new Error("OCI object exceeded expected byte size during checksum");
      }
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  const sha256 = hash.digest("hex");
  if (byteSize !== expectedByteSize || sha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error(`OCI object SHA-256 mismatch for ${key}`);
  }
  return { key, bucket: targetBucket, byteSize, sha256, etag: res.headers.get("etag")?.replaceAll('"', "") ?? null, verified: true as const };
}


/** OCI versioned-object metadata for a single diagnostic write. */
type DiagnosticObjectVersion = {
  versionId: string;
  etag: string | null;
};

/** Delete only the exact version created by this diagnostic, never a delete marker. */
async function deleteDiagnosticVersion(key: string, bucket: string, versionId: string) {
  if (!versionId || /[\r\n]/.test(versionId)) throw new Error("OCI diagnostic version ID is missing or invalid");
  const cfg = config();
  const namespace = await resolveNamespace(cfg);
  const query = new URLSearchParams({ versionId });
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(bucket)}/o/${encodedObjectName(key)}?${query.toString()}`;
  const deletion = await signedFetch({ cfg, method: "DELETE", path });
  if (!deletion.ok && deletion.status !== 404) {
    throw new Error(`OCI version-specific cleanup failed (${deletion.status})`);
  }
  const check = await signedFetch({ cfg, method: "HEAD", path });
  if (check.status === 404) return { deleted: deletion.status !== 404, absentAfterCleanup: true as const };
  if (check.ok) return { deleted: deletion.status !== 404, absentAfterCleanup: false as const, error: "Exact diagnostic object version still exists" };
  return { deleted: deletion.status !== 404, absentAfterCleanup: false as const, error: `Version cleanup verification failed (${check.status})` };
}

/** Run a bounded Primary -> Recovery smoke test with exact version-aware cleanup. */
export async function runOciStorageSmokeTest(opts?: { copyTimeoutMs?: number; cleanupTimeoutMs?: number; pollIntervalMs?: number }) {
  const cfg = config();
  const recoveryBucket = bridgeEnv.ociRecoveryBucket();
  if (!recoveryBucket || recoveryBucket === cfg.bucket) {
    throw new Error("Distinct OCI Primary and Recovery buckets are required");
  }
  const access = await diagnoseOciStorageAccess();
  const nonce = randomUUID();
  const sourceKey = `bridge-private/diagnostics/oci-smoke-${nonce}.txt`;
  const recoveryKey = sourceKey;
  const payload = `StreamVista OCI storage verification\\nNonce: ${nonce}\\n`;
  const expectedSha256 = createHash("sha256").update(payload, "utf8").digest("hex");
  const expectedByteSize = Buffer.byteLength(payload, "utf8");
  const namespace = await resolveNamespace(cfg);
  const putObject = async (bucket: string): Promise<DiagnosticObjectVersion> => {
    const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(bucket)}/o/${encodedObjectName(sourceKey)}`;
    const url = new URL(path, endpoint(cfg.region));
    const headers = signHeaders({ cfg, method: "PUT", url, body: payload, contentType: "text/plain; charset=utf-8" });
    const response = await fetch(url, {
      method: "PUT", headers, body: payload, signal: AbortSignal.timeout(30_000), redirect: "error",
    });
    if (!response.ok) throw new Error(`OCI smoke-test upload failed (${response.status})`);
    const versionId = response.headers.get("version-id");
    if (!versionId) throw new Error("OCI Primary upload returned no version ID; cleanup cannot be verified safely");
    return { versionId, etag: response.headers.get("etag")?.replaceAll('"', "") ?? null };
  };
  const cleanupOne = async (key: string, bucket: string, version: DiagnosticObjectVersion | null) => {
    if (!version?.versionId) {
      return { attempted: false, deleted: false, absentAfterCleanup: false as const, error: "Exact OCI object version ID was not captured; cleanup is unverified" };
    }
    try {
      return { attempted: true, ...(await deleteDiagnosticVersion(key, bucket, version.versionId)), error: null };
    } catch (error) {
      return { attempted: true, deleted: false, absentAfterCleanup: false, error: error instanceof Error ? error.message : "Unknown cleanup error" };
    }
  };

  let primaryVersion: DiagnosticObjectVersion | null = null;
  let recoveryVersion: DiagnosticObjectVersion | null = null;
  let recoveryWorkRequestId: string | null = null;
  let primary: { byteSize: number; sha256: string } | null = null;
  let recovery: { byteSize: number; sha256: string } | null = null;
  let operationError: string | null = null;
  try {
    primaryVersion = await putObject(cfg.bucket);
    primary = await verifyObjectSha256(sourceKey, expectedSha256, expectedByteSize, cfg.bucket);
    if (!primaryVersion.etag) throw new Error("OCI Primary upload returned no ETag");
    const copied = await sealVerifiedObject(
      sourceKey,
      recoveryKey,
      primaryVersion.etag,
      {
        onWorkRequestId: (id) => { recoveryWorkRequestId = id; },
        timeoutMs: opts?.copyTimeoutMs ?? 45_000,
        pollIntervalMs: opts?.pollIntervalMs ?? 1_000,
      },
      recoveryBucket,
    );
    // The destination key is a fresh UUID. Its current HEAD version therefore
    // identifies the version produced by this copy; require that identity.
    recoveryVersion = {
      versionId: copied.versionId ?? "",
      etag: copied.etag,
    };
    if (!recoveryVersion.versionId) throw new Error("OCI Recovery copy returned no version ID; cleanup is unverified");
    recovery = await verifyObjectSha256(recoveryKey, expectedSha256, expectedByteSize, recoveryBucket);
    if (primary.sha256 !== recovery.sha256 || primary.byteSize !== recovery.byteSize) {
      throw new Error("OCI Primary and Recovery smoke-test checksums differ");
    }
  } catch (error) {
    operationError = error instanceof Error ? error.message : "Unknown OCI diagnostic failure";
  }

  // If the asynchronous copy exceeded its first poll window, keep checking its
  // work request before cleanup. A timeout is not proof that the copy stopped.
  let recoveryResolutionError: string | null = null;
  if (!recoveryVersion && recoveryWorkRequestId) {
    try {
      await pollWorkRequest(cfg, recoveryWorkRequestId, {
        timeoutMs: opts?.cleanupTimeoutMs ?? 60_000,
        pollIntervalMs: opts?.pollIntervalMs ?? 1_000,
        propagationGracePeriodMs: 10_000,
      });
      const copied = await verifyObject(recoveryKey, undefined, recoveryBucket);
      if (copied.versionId) recoveryVersion = { versionId: copied.versionId, etag: copied.etag };
      else recoveryResolutionError = "Recovery copy completed but OCI did not return its version ID";
    } catch (error) {
      recoveryResolutionError = error instanceof Error ? error.message : "Recovery copy completion remains unresolved";
    }
  }

  const recoveryCleanup = await cleanupOne(recoveryKey, recoveryBucket, recoveryVersion);
  const primaryCleanup = await cleanupOne(sourceKey, cfg.bucket, primaryVersion);
  const cleanupVerified = recoveryCleanup.absentAfterCleanup && primaryCleanup.absentAfterCleanup
    && !recoveryCleanup.error && !primaryCleanup.error && !recoveryResolutionError;
  const passed = !operationError && Boolean(primary && recovery) && cleanupVerified;

  return {
    passed,
    authenticated: access.authenticated,
    privateKeyValid: access.privateKeyValid,
    fingerprintMatches: access.fingerprintMatches,
    region: cfg.region,
    namespace,
    primary: { uploaded: Boolean(primary), sha256Verified: Boolean(primary), byteSize: primary?.byteSize ?? null, sha256: primary?.sha256 ?? null, bucket: cfg.bucket },
    recovery: { copied: Boolean(recovery), sha256Verified: Boolean(recovery), byteSize: recovery?.byteSize ?? null, sha256: recovery?.sha256 ?? null, bucket: recoveryBucket },
    operationError,
    cleanup: { verified: cleanupVerified, primary: primaryCleanup, recovery: recoveryCleanup, recoveryResolutionError },
    executedAt: new Date().toISOString(),
  };
}

export async function deleteObject(key: string, bucket?: string) {
  const cfg = config();
  const namespace = await resolveNamespace(cfg);
  const targetBucket = bucket?.trim() || cfg.bucket;
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(targetBucket)}/o/${encodedObjectName(key)}`;
  const res = await signedFetch({ cfg, method: "DELETE", path });
  if (!res.ok && res.status !== 404) throw new Error(`OCI object deletion failed (${res.status})`);
  return { deleted: res.status !== 404, key };
}


/**
 * Production OCI access diagnostic. The companion smoke test performs a bounded
 * nonce-scoped upload, checksum read-back, Recovery copy, checksum verification,
 * and exact-key cleanup. Credentials are never returned. This is not read-only.
 */
export async function diagnoseOciStorageAccess() {
  const cfg = config();
  const derived = derivedFingerprint(cfg.privateKey);
  const configured = cfg.fingerprint.toLowerCase();
  if (configured !== derived.toLowerCase()) {
    throw new Error("OCI fingerprint does not match the public key derived from the configured private key");
  }
  const namespace = await resolveNamespace(cfg);
  const buckets = [
    { role: "PRIMARY" as const, name: cfg.bucket },
    { role: "RECOVERY" as const, name: bridgeEnv.ociRecoveryBucket() },
  ];
  if (!buckets[1].name || buckets[1].name === buckets[0].name) {
    throw new Error("OCI Primary and Recovery buckets must both be configured and distinct");
  }
  const results = [];
  for (const bucket of buckets) {
    const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(bucket.name!)}/`;
    const response = await signedFetch({ cfg, method: "GET", path, timeoutMs: 15_000 });
    if (!response.ok) {
      throw new Error(`OCI ${bucket.role} bucket access check failed (${response.status})`);
    }
    results.push({ role: bucket.role, bucket: bucket.name, accessible: true });
  }
  return {
    authenticated: true as const,
    privateKeyValid: true as const,
    fingerprintMatches: true as const,
    region: cfg.region,
    namespace,
    buckets: results,
    writePermissionVerified: false as const,
    executedAt: new Date().toISOString(),
  };
}

export function titleAssetKey(opts: { ownerUserId: string; titleId: string; kind: string; filename: string }) {
  const safe = opts.filename.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
  return `bridge/${opts.ownerUserId}/${opts.titleId}/${opts.kind}/${Date.now()}-${safe}`;
}


/**
 * Fetch an Object Storage object through the server-side OCI request signer.
 * The caller streams this response to an authorized client; no PAR URL or
 * object path is returned to the browser.
 */
export async function fetchObjectResponse(key: string, bucket?: string, range?: string) {
  const cfg = config();
  const targetBucket = bucket?.trim() || cfg.bucket;
  const namespace = await resolveNamespace(cfg);
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(targetBucket)}/o/${encodedObjectName(key)}`;
  // The response body is streamed after fetch() resolves. Allow enough time
  // for a large poster to finish instead of aborting the body at the default
  // 15-second control-plane deadline.
  return signedFetch({
    cfg,
    method: "GET",
    path,
    timeoutMs: 120_000,
    headers: range ? { range } : undefined,
  });
}

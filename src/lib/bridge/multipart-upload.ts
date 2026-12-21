export const MULTIPART_PART_SIZE = 16 * 1024 * 1024;
export const MULTIPART_MIN_FILE = 512 * 1024 * 1024;
/** Largest single file Bridge accepts. A 142-minute ProRes master can pass
 * 200 GiB, so the old 200 GiB cap rejected real masters with a raw
 * validation error. Part size grows for very large files (below) so the
 * OCI 10,000-part ceiling is never hit at this limit. */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024 * 1024;
export const MAX_UPLOAD_GB = 500;

/** 16 MiB parts normally; larger parts when a file would need >9,000 parts. */
export function partSizeFor(fileSize: number) {
  if (!Number.isSafeInteger(fileSize) || fileSize <= MULTIPART_PART_SIZE * 9000) return MULTIPART_PART_SIZE;
  const mib = 1024 * 1024;
  return Math.ceil(fileSize / 9000 / mib) * mib;
}

/** Plain-language upload error. Server validation failures arrive as a raw
 * JSON array (zod) — never show that to the owner. */
export function plainUploadError(raw: string): string {
  const text = (raw ?? "").trim();
  if (text.startsWith("[")) {
    try {
      const issues = JSON.parse(text) as Array<{ path?: unknown[]; code?: string }>;
      if (Array.isArray(issues)) {
        const tooBig = issues.some((i) => i?.code === "too_big" && Array.isArray(i.path) && i.path.includes("byteSize"));
        if (tooBig) {
          return `This file is too large for Bridge upload (maximum ${MAX_UPLOAD_GB} GB). Export a smaller master (H.264/H.265) and try again — nothing was uploaded.`;
        }
        return "Bridge could not accept this file. Refresh the page and try again — if it repeats, tell Bridge support which file you selected.";
      }
    } catch { /* fall through */ }
  }
  return text || "Upload failed. Please try again.";
}

export type UploadSession = {
  version: 1;
  titleId: string;
  kind: string;
  assetId: string;
  uploadId: string;
  partBaseUrl: string;
  fileName: string;
  fileSize: number;
  lastModified: number;
  partSize: number;
  completedParts: number[];
  committed: boolean;
  expiresAt: number;
};

export function sessionStorageKey(titleId: string, kind: string) {
  return `bridge-upload:${titleId}:${kind}`;
}

export function partCount(fileSize: number, partSize = MULTIPART_PART_SIZE) {
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) return 0;
  return Math.ceil(fileSize / partSize);
}

export function partSlice(fileSize: number, partNumber: number, partSize = MULTIPART_PART_SIZE) {
  const start = (partNumber - 1) * partSize;
  const end = Math.min(fileSize, start + partSize);
  return { start, end };
}

export function nextPart(completed: readonly number[], total: number) {
  const done = new Set(completed);
  for (let part = 1; part <= total; part += 1) {
    if (!done.has(part)) return part;
  }
  return null;
}

export function loadedBytes(completed: readonly number[], fileSize: number, partSize = MULTIPART_PART_SIZE) {
  let loaded = 0;
  for (const part of completed) {
    const { start, end } = partSlice(fileSize, part, partSize);
    if (end > start) loaded += end - start;
  }
  return Math.min(fileSize, loaded);
}

export function sameUploadFile(
  session: { fileName: string; fileSize: number; lastModified: number },
  file: { name: string; size: number; lastModified: number },
) {
  return session.fileName === file.name && session.fileSize === file.size && session.lastModified === file.lastModified;
}

/** The part URL is a write capability. Accept only this region's Oracle host and this object key. */
export function multipartTargetAllowed(partBaseUrl: string, region: string, objectKey: string) {
  let url: URL;
  try {
    url = new URL(partBaseUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.host !== `objectstorage.${region}.oraclecloud.com`) return false;
  const path = url.pathname;
  if (!path.startsWith("/p/") || !path.endsWith("/")) return false;
  const decoded = safeDecode(path);
  return decoded.includes(`/u/${objectKey}/id/`) || path.includes(`/u/${encodeURIComponent(objectKey)}/id/`);
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

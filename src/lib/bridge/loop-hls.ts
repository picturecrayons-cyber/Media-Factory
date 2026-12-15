export type LoopHlsResourceKind = "PLAYLIST" | "SEGMENT" | "INIT" | "KEY";

export type LoopHlsResource = {
  path: string;
  assetVersionId: string;
  kind: LoopHlsResourceKind;
  version: number;
  sha256: string;
  byteSize: number;
  contentType: string;
  qcCaseId: string;
};

export type LoopHlsPackage = {
  packageVersion: 1;
  masterPlaylistPath: string;
  resources: LoopHlsResource[];
};

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** HLS paths are package-relative identifiers, never URLs or filesystem paths. */
export function isSafeLoopHlsPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 512) return false;
  if (/[\\?#%]/.test(value) || value.startsWith("/")) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.includes("//")) return false;
  const parts = value.split("/");
  return parts.every((part) => part.length > 0 && part !== "." && part !== ".." && /^[A-Za-z0-9._-]+$/.test(part));
}

export function parseLoopHlsPackage(metadata: unknown, packageAssetVersionIds: unknown): LoopHlsPackage | null {
  if (!record(metadata) || !Array.isArray(packageAssetVersionIds) || !Array.isArray(metadata.resources)) return null;
  const ids = packageAssetVersionIds.filter(text);
  if (ids.length !== packageAssetVersionIds.length || new Set(ids).size !== ids.length) return null;
  if (metadata.packageVersion !== 1 || !isSafeLoopHlsPath(metadata.masterPlaylistPath)) return null;

  const resources: LoopHlsResource[] = [];
  const paths = new Set<string>();
  const resourceIds = new Set<string>();
  for (const item of metadata.resources) {
    if (!record(item) || !isSafeLoopHlsPath(item.path) ||
        !text(item.assetVersionId) || !/^[A-Za-z0-9_-]{1,128}$/.test(item.assetVersionId) ||
        !["PLAYLIST", "SEGMENT", "INIT", "KEY"].includes(String(item.kind)) ||
        !Number.isSafeInteger(item.version) || Number(item.version) < 1 ||
        !text(item.sha256) || !/^[a-f0-9]{64}$/i.test(item.sha256) ||
        !Number.isSafeInteger(item.byteSize) || Number(item.byteSize) <= 0 ||
        !text(item.contentType) || !text(item.qcCaseId) || !/^[A-Za-z0-9_-]{1,128}$/.test(item.qcCaseId) ||
        !ids.includes(item.assetVersionId) || paths.has(item.path) || resourceIds.has(item.assetVersionId)) return null;
    paths.add(item.path);
    resourceIds.add(item.assetVersionId);
    resources.push({
      path: item.path,
      assetVersionId: item.assetVersionId,
      kind: item.kind as LoopHlsResourceKind,
      version: Number(item.version),
      sha256: item.sha256.toLowerCase(),
      byteSize: Number(item.byteSize),
      contentType: item.contentType.toLowerCase(),
      qcCaseId: item.qcCaseId,
    });
  }
  const master = resources.find((item) => item.path === metadata.masterPlaylistPath && item.kind === "PLAYLIST");
  if (!master || resourceIds.size !== ids.length || resources.some((item) => item.kind === "PLAYLIST" && !item.contentType.includes("mpegurl"))) return null;
  return { packageVersion: 1, masterPlaylistPath: metadata.masterPlaylistPath, resources };
}

function resolveRelativePath(basePath: string, uri: string): string | null {
  if (!isSafeLoopHlsPath(uri)) return null;
  const base = basePath.split("/");
  base.pop();
  for (const part of uri.split("/")) base.push(part);
  const resolved: string[] = [];
  for (const part of base) {
    if (part === "." || part === "") return null;
    if (part === "..") {
      if (!resolved.length) return null;
      resolved.pop();
    } else resolved.push(part);
  }
  return resolved.join("/");
}

export function rewriteLoopHlsPlaylist(
  playlist: string,
  playlistPath: string,
  hlsPackage: LoopHlsPackage,
  makeResourceUri: (assetVersionId: string) => string,
): string | null {
  if (typeof playlist !== "string" || playlist.length > 2_000_000 || !playlist.startsWith("#EXTM3U")) return null;
  if (!isSafeLoopHlsPath(playlistPath)) return null;
  const allowlist = new Map(hlsPackage.resources.map((resource) => [resource.path, resource]));
  const lines = playlist.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 20_000) return null;

  const rewrite = (rawUri: string, expectedKind: LoopHlsResourceKind): string | null => {
    const resolved = resolveRelativePath(playlistPath, rawUri);
    if (!resolved) return null;
    const resource = allowlist.get(resolved);
    if (!resource || resource.kind !== expectedKind) return null;
    return makeResourceUri(resource.assetVersionId);
  };

  const output: string[] = [];
  let nextUriIsPlaylist = false;
  for (const line of lines) {
    if (!line) { output.push(line); continue; }
    if (line.startsWith("#")) {
      const isKeyTag = line.startsWith("#EXT-X-KEY:") || line.startsWith("#EXT-X-SESSION-KEY:");
      if (isKeyTag) {
        const method = /\bMETHOD=([^,]+)/.exec(line)?.[1];
        const keyFormat = /(?:^|,)KEYFORMAT="([^"]+)"/.exec(line)?.[1];
        if (!method || !["AES-128", "NONE"].includes(method) || (keyFormat && keyFormat !== "identity")) return null;
      }
      if (line.startsWith("#EXT-X-STREAM-INF:")) nextUriIsPlaylist = true;
      const uriAttributes = [...line.matchAll(/\bURI\s*=\s*("[^"]*"|[^,]*)/g)];
      if (uriAttributes.some((match) => !match[1].startsWith('"') || !match[1].endsWith('"'))) return null;
      if (uriAttributes.length) {
        const expectedKind = isKeyTag ? "KEY" :
          line.startsWith("#EXT-X-MAP:") ? "INIT" :
          line.startsWith("#EXT-X-MEDIA:") || line.startsWith("#EXT-X-I-FRAME-STREAM-INF:") ? "PLAYLIST" : null;
        if (!expectedKind) return null;
        let invalid = false;
        const rewritten = line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          const target = rewrite(uri, expectedKind);
          if (!target) { invalid = true; return _match; }
          return `URI="${target}"`;
        });
        if (invalid) return null;
        output.push(rewritten);
      } else output.push(line);
      continue;
    }
    const expectedKind = nextUriIsPlaylist ? "PLAYLIST" : "SEGMENT";
    nextUriIsPlaylist = false;
    const target = rewrite(line.trim(), expectedKind);
    if (!target) return null;
    output.push(target);
  }
  return output.join("\n");
}

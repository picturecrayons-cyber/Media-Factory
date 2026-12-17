import { posix } from "node:path";

export type HlsPackageResource = {
  resourceId: string;
  relativePath: string;
  resourceKind: "MANIFEST" | "SEGMENT";
};

const RESOURCE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_PLAYLIST_BYTES = 1024 * 1024;

function resolvePackagePath(manifestPath: string, reference: string): string {
  const value = reference.trim();
  if (!value || value.startsWith("/") || value.startsWith("//") ||
      value.includes("\\") || value.includes("?") || value.includes("#") ||
      /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    throw new Error("HLS playlist contains a non-package resource URI");
  }
  const resolved = posix.normalize(posix.join(posix.dirname(manifestPath), value));
  if (!resolved || resolved === "." || resolved === ".." ||
      resolved.startsWith("../") || resolved.startsWith("/")) {
    throw new Error("HLS playlist resource escapes its package root");
  }
  return resolved;
}

/** Rewrites only package-local registered resources to opaque Bridge IDs. */
export function rewriteBridgeHlsPlaylist(
  playlist: string,
  manifestPath: string,
  resources: HlsPackageResource[],
): { playlist: string; rewrittenCount: number } {
  if (Buffer.byteLength(playlist, "utf8") > MAX_PLAYLIST_BYTES) {
    throw new Error("HLS playlist exceeds the supported size");
  }
  const normalizedManifest = posix.normalize(manifestPath);
  if (!normalizedManifest || normalizedManifest.startsWith("../") || normalizedManifest.startsWith("/")) {
    throw new Error("HLS manifest path is invalid");
  }
  const firstLine = playlist.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0]?.trim();
  if (firstLine !== "#EXTM3U") throw new Error("HLS manifest header is invalid");

  const byPath = new Map<string, HlsPackageResource>();
  for (const resource of resources) {
    if (!RESOURCE_ID.test(resource.resourceId) || resource.resourceId === "master") {
      throw new Error("HLS package contains an invalid resource identifier");
    }
    const path = posix.normalize(resource.relativePath);
    if (!path || path.startsWith("../") || path.startsWith("/")) {
      throw new Error("HLS package contains an invalid resource path");
    }
    if (byPath.has(path)) throw new Error("HLS package contains duplicate resource paths");
    byPath.set(path, resource);
  }

  let rewrittenCount = 0;
  const rewriteReference = (raw: string, expectedKind: "MANIFEST" | "SEGMENT") => {
    const path = resolvePackagePath(normalizedManifest, raw);
    const resource = byPath.get(path);
    if (!resource) throw new Error("HLS playlist references an unregistered package resource");
    if (resource.resourceKind !== expectedKind) {
      throw new Error("HLS playlist resource kind does not match its reference context");
    }
    rewrittenCount += 1;
    return "__BRIDGE_HLS_RESOURCE__/" + resource.resourceId;
  };

  let nextLineKind: "MANIFEST" | "SEGMENT" = "SEGMENT";
  const output = playlist.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      if (!trimmed.startsWith("#")) return line;
      if (/^#EXT-X-(SESSION-)?KEY:/i.test(trimmed)) {
        throw new Error("Encrypted HLS key URIs are not supported by this delivery contract");
      }
      if (/^#EXT-X-STREAM-INF:/i.test(trimmed)) nextLineKind = "MANIFEST";
      if (!/URI="/i.test(line)) return line;
      const tag = trimmed.slice(1, trimmed.indexOf(":") >= 0 ? trimmed.indexOf(":") : undefined).toUpperCase();
      const expectedKind = tag === "EXT-X-MEDIA" || tag === "EXT-X-I-FRAME-STREAM-INF" ||
        tag === "EXT-X-RENDITION-REPORT" ? "MANIFEST" :
        tag === "EXT-X-MAP" || tag === "EXT-X-PART" || tag === "EXT-X-PRELOAD-HINT" ? "SEGMENT" : null;
      if (!expectedKind) throw new Error("HLS playlist contains an unsupported URI attribute");
      return line.replace(/URI="([^"]+)"/g, (_match, uri: string) =>
        'URI="' + rewriteReference(uri, expectedKind) + '"');
    }
    const rewritten = rewriteReference(trimmed, nextLineKind);
    nextLineKind = "SEGMENT";
    return rewritten;
  }).join("\n");

  if (rewrittenCount === 0 || !output.startsWith("#EXTM3U") || output.includes("://")) {
    throw new Error("HLS playlist has no protected package resources or contains an unsafe URI");
  }
  return { playlist: output, rewrittenCount };
}

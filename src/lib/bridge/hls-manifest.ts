import path from "node:path";

export type HlsManifestResource = {
  resource_id: string;
  relative_path: string;
};

const RESOURCE_ID = /^[A-Za-z0-9_-]{1,128}$/;

function resolveResourceId(
  uri: string,
  manifestRelativePath: string,
  resources: HlsManifestResource[],
): string {
  const value = uri.trim();
  if (
    !value ||
    value.startsWith("/") ||
    value.startsWith("\\") ||
    value.includes("\\") ||
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.includes("?") ||
    value.includes("#")
  ) {
    throw new Error("HLS manifest contains an external or unsafe resource URI");
  }

  const normalized = path.posix.normalize(
    path.posix.join(path.posix.dirname(manifestRelativePath), value),
  );
  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.startsWith("/")
  ) {
    throw new Error("HLS manifest resource escapes its registered package");
  }

  const match = resources.find((resource) => resource.relative_path === normalized);
  if (!match || !RESOURCE_ID.test(match.resource_id)) {
    throw new Error("HLS manifest references an unregistered resource");
  }
  return match.resource_id;
}

/**
 * Replace every HLS URI with a Bridge resource marker. The Loop proxy converts
 * these markers into short-lived, user-bound tokens; no storage path escapes.
 */
export function rewriteHlsManifestToResourceMarkers(
  manifest: string,
  manifestRelativePath: string,
  resources: HlsManifestResource[],
): string {
  if (
    typeof manifest !== "string" ||
    !manifest.startsWith("#EXTM3U") ||
    manifest.length > 2_000_000 ||
    manifest.includes("\0")
  ) {
    throw new Error("HLS manifest is invalid or exceeds the supported size");
  }

  const rewriteUri = (uri: string) =>
    `bridge-resource://${resolveResourceId(uri, manifestRelativePath, resources)}`;

  const lines = manifest.split(/\\r?\\n/);
  const rewritten = lines.map((line) => {
    if (!line) return line;

    if (line.startsWith("#")) {
      return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${rewriteUri(uri)}"`);
    }

    return rewriteUri(line);
  });

  return rewritten.join("\\n");
}

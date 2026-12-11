/** Browser previews use response overrides on a short-lived signed read URL.
 * The stored object is never rewritten by this helper. */
export function previewUrlFor(signedUrl: string, kind: string, contentType: string | null) {
  const url = new URL(signedUrl);
  const type = inlineContentType(kind, contentType);
  if (type) url.searchParams.set("httpResponseContentType", type);
  url.searchParams.set("httpResponseContentDisposition", "inline");
  return url.toString();
}

function inlineContentType(kind: string, contentType: string | null) {
  const stored = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (stored.startsWith("video/") || stored.startsWith("image/")) return stored;
  if (stored.includes("pdf") || kind === "censor_certificate") return "application/pdf";
  if (["subtitle", "captions", "closed_caption"].includes(kind) || stored.includes("subrip")) return "text/plain; charset=utf-8";
  if (stored.includes("vtt")) return "text/vtt; charset=utf-8";
  if (kind === "master" || kind === "screener" || kind === "trailer") return "video/mp4";
  if (["poster", "poster_vertical", "poster_horizontal", "thumbnail"].includes(kind)) return "image/jpeg";
  return null;
}

import { createFileRoute } from "@tanstack/react-router";
import { OG_SHARE_IMAGE_BASE64 } from "@/lib/bridge/og-share-images.server";

// Public 1200x630 share card for WhatsApp / social previews.
//   /api/public/og.jpg?v=20261219                       -> Bridge slate card
//   /api/public/og.jpg?film=pranayam-1947&v=20261219    -> per-film card
// Artwork is embedded base64 (see og-share-images.server.ts) so no binary
// asset or storage lookup is needed; the ?v= version busts scraper caches
// (WhatsApp caches og:image aggressively) when the artwork changes.
const FILM_ALIASES = new Map([
  ["jananam", "jananam-1947"],
  ["jananam-1947", "jananam-1947"],
  ["jananam-1947-pranayam-thudarunnu", "jananam-1947"],
  ["pranayam", "pranayam-1947"],
  ["pranayam-1947", "pranayam-1947"],
  ["malayalakkara", "malayalakkara-residency"],
  ["malayalakkara-residency", "malayalakkara-residency"],
]);

const decoded = new Map<string, Uint8Array<ArrayBuffer>>();

function imageBytes(key: string): Uint8Array<ArrayBuffer> {
  let bytes = decoded.get(key);
  if (!bytes) {
    const binary = atob(OG_SHARE_IMAGE_BASE64[key]);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    decoded.set(key, bytes);
  }
  return bytes;
}

function ogResponse(request: Request, includeBody: boolean): Response {
  const film = (new URL(request.url).searchParams.get("film") ?? "")
    .toLowerCase()
    .trim();
  // Unknown/absent film falls back to the slate card so a shared link
  // always renders a thumbnail instead of a broken image.
  const key = FILM_ALIASES.get(film) ?? "main";
  const bytes = imageBytes(key);
  const etag = `"og-20261219-${key}"`;
  const headers = {
    "Content-Type": "image/jpeg",
    "Content-Length": String(bytes.byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
  };
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(includeBody ? bytes : null, { status: 200, headers });
}

export const Route = createFileRoute("/api/public/og.jpg")({
  server: {
    handlers: {
      GET: async ({ request }) => ogResponse(request, true),
      HEAD: async ({ request }) => ogResponse(request, false),
    },
  },
});

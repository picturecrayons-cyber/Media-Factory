import { createFileRoute } from "@tanstack/react-router";
import { OG_SHARE_IMAGE_BASE64 } from "@/lib/bridge/og-share-images.server";

// Public Bridge share card. Film-specific artwork is not served from Bridge:
// consumer film discovery and approved public artwork belong on Crayons Loop.
// A generic Bridge slate card cannot disclose a private or not-yet-published title.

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
  // Ignore legacy ?film= values. Bridge never exposes per-title OG artwork.
  const key = "main";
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

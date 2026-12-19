// Canonical artwork slot mapping (audit 2026-12-19).
// Every slot gets exactly one kind; a poster (with baked title/credits text)
// must never fill a backdrop slot, and a vertical poster must never be
// stretched across a 16:9 hero. Until a clean backdrop is uploaded, Loop
// shows the poster contained over a blurred fill instead.
export const ARTWORK_SLOTS = {
  poster_vertical: { label: "Poster — vertical", aspect: 2 / 3, minWidth: 1000, minHeight: 1500, derivative: { width: 480, height: 720 }, slot: "Cards (2:3)" },
  poster_horizontal: { label: "Horizontal poster", aspect: 16 / 9, minWidth: 1280, minHeight: 720, derivative: { width: 960, height: 540 }, slot: "Wide poster cards (title text OK)" },
  backdrop_horizontal: { label: "Backdrop — clean, no text", aspect: 16 / 9, minWidth: 1920, minHeight: 1080, derivative: { width: 1600, height: 900 }, slot: "Loop hero / modal backdrop" },
  thumbnail: { label: "Thumbnail", aspect: 16 / 9, minWidth: 640, minHeight: 360, derivative: { width: 640, height: 360 }, slot: "Rows / continue watching" },
} as const;
export type ArtworkKind = keyof typeof ARTWORK_SLOTS;
export const isArtworkKind = (k: string): k is ArtworkKind => k in ARTWORK_SLOTS;

/** Block wrong-aspect uploads; warn (allow) below recommended resolution. */
export function validateArtworkDimensions(kind: string, width: number, height: number):
  | { ok: true; warning?: string } | { ok: false; message: string } {
  if (!isArtworkKind(kind) || !width || !height) return { ok: true };
  const spec = ARTWORK_SLOTS[kind];
  const ratio = width / height;
  if (Math.abs(ratio - spec.aspect) / spec.aspect > 0.08) {
    const want = spec.aspect < 1 ? "vertical 2:3" : "horizontal 16:9";
    return { ok: false, message: `${spec.label} must be ${want}. This file is ${width}×${height}. Upload it in the matching slot instead.` };
  }
  if (width < spec.minWidth || height < spec.minHeight) {
    return { ok: true, warning: `${spec.label} is ${width}×${height}; ${spec.minWidth}×${spec.minHeight}+ recommended for sharp display. Uploading anyway.` };
  }
  return { ok: true };
}

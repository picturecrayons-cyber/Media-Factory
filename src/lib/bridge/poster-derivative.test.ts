import assert from "node:assert/strict";
import test from "node:test";
import {
  PosterDerivativeCache,
  derivePosterJpeg,
  isDerivablePosterType,
  posterDerivativeCacheKey,
  shouldDerivePoster,
} from "./poster-derivative.ts";

const MB = 1024 * 1024;

test("derivative only for large POSTER artwork, never master/trailer", () => {
  // Jananam shape: ~18.6 MB vertical print original.
  assert.equal(
    shouldDerivePoster({
      role: "POSTER",
      byteSize: 18.6 * MB,
      contentType: "image/jpeg",
    }),
    true,
  );
  // Legacy assets with no recorded content_type still derive; the route
  // verifies the upstream image type before resizing.
  assert.equal(
    shouldDerivePoster({ role: "POSTER", byteSize: 18.6 * MB, contentType: null }),
    true,
  );
  // Already web-sized posters are served untouched.
  assert.equal(
    shouldDerivePoster({ role: "POSTER", byteSize: 140 * 1024, contentType: "image/jpeg" }),
    false,
  );
  // Private master/screener and trailer bytes are never re-encoded here.
  assert.equal(
    shouldDerivePoster({ role: "MASTER", byteSize: 18.6 * MB, contentType: "image/jpeg" }),
    false,
  );
  assert.equal(
    shouldDerivePoster({ role: "TRAILER", byteSize: 18.6 * MB, contentType: "video/mp4" }),
    false,
  );
  // Non-image or oversized inputs stream the original instead of buffering.
  assert.equal(
    shouldDerivePoster({ role: "POSTER", byteSize: 18.6 * MB, contentType: "application/pdf" }),
    false,
  );
  assert.equal(
    shouldDerivePoster({ role: "POSTER", byteSize: 60 * MB, contentType: "image/jpeg" }),
    false,
  );
  assert.equal(isDerivablePosterType("image/png"), true);
  assert.equal(isDerivablePosterType("video/mp4"), false);
});

test("cache key binds asset identity, size and checksum", () => {
  const a = posterDerivativeCacheKey({ id: "a1", byte_size: 100, checksum_sha256: "abc" });
  assert.notEqual(
    a,
    posterDerivativeCacheKey({ id: "a2", byte_size: 100, checksum_sha256: "abc" }),
  );
  assert.notEqual(
    a,
    posterDerivativeCacheKey({ id: "a1", byte_size: 101, checksum_sha256: "abc" }),
  );
  assert.equal(
    a,
    posterDerivativeCacheKey({ id: "a1", byte_size: 100, checksum_sha256: "abc" }),
  );
});

test("derivative cache is a bounded LRU", () => {
  const cache = new PosterDerivativeCache(2, 10);
  cache.set("a", new Uint8Array(4));
  cache.set("b", new Uint8Array(4));
  assert.equal(cache.get("a")?.byteLength, 4);
  cache.set("c", new Uint8Array(4));
  // "b" was least recently used and is evicted; entry and byte caps hold.
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a")?.byteLength, 4);
  assert.equal(cache.get("c")?.byteLength, 4);
  cache.set("huge", new Uint8Array(11));
  assert.equal(cache.get("huge"), undefined);
});

test("derivePosterJpeg shrinks a print-size vertical poster, aspect kept", async () => {
  const { default: sharp } = await import("sharp");
  // Synthetic noisy 2000x2920 (2:3 vertical) source, JPEG-encoded large.
  const width = 2000;
  const height = 2920;
  const raw = Buffer.alloc(width * height * 3);
  let seed = 42;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    raw[i] = seed % 256;
  }
  const original = await sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer();
  const derived = await derivePosterJpeg(new Uint8Array(original));
  const meta = await sharp(derived).metadata();
  assert.equal(meta.format, "jpeg");
  assert.equal(meta.width, 720);
  // Vertical stays vertical: 720x1051 for a 2:3 source, never swapped.
  assert.equal(meta.height, 1051);
  assert.ok(
    derived.byteLength < original.byteLength / 4,
    `derived ${derived.byteLength} should be far below original ${original.byteLength}`,
  );
});

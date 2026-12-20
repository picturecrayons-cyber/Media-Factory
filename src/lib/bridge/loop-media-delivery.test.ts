import assert from "node:assert/strict";
import test from "node:test";
import {
  parObjectMatchesAsset,
  parTtlSeconds,
  wantsParRedirect,
} from "./loop-media-delivery.ts";

test("PAR TTL covers a viewing session for master, shorter for trailer, none for poster", () => {
  assert.equal(parTtlSeconds("MASTER"), 6 * 60 * 60);
  assert.equal(parTtlSeconds("TRAILER"), 60 * 60);
  assert.equal(parTtlSeconds("POSTER"), 0);
});

test("direct delivery only for video roles when Loop explicitly asks", () => {
  assert.equal(wantsParRedirect("MASTER", "par-redirect"), true);
  assert.equal(wantsParRedirect("TRAILER", "par-redirect"), true);
  assert.equal(wantsParRedirect("POSTER", "par-redirect"), false);
  assert.equal(wantsParRedirect("MASTER", null), false);
  assert.equal(wantsParRedirect("MASTER", "stream"), false);
});

test("PAR is minted only when the live object matches the verified asset", () => {
  const base = {
    role: "MASTER" as const,
    recordedByteSize: 39_675_600_000,
    recordedContentType: "video/mp4",
    liveByteSize: 39_675_600_000,
    liveContentType: "video/mp4",
  };
  assert.equal(parObjectMatchesAsset(base), true);
  assert.equal(
    parObjectMatchesAsset({ ...base, liveByteSize: 123 }),
    false,
  );
  assert.equal(
    parObjectMatchesAsset({ ...base, liveContentType: "text/html" }),
    false,
  );
  // Legacy asset without recorded type/size: video type still required.
  assert.equal(
    parObjectMatchesAsset({
      ...base,
      recordedByteSize: null,
      recordedContentType: null,
    }),
    true,
  );
  assert.equal(
    parObjectMatchesAsset({
      ...base,
      recordedByteSize: null,
      recordedContentType: null,
      liveContentType: "application/octet-stream",
    }),
    false,
  );
});

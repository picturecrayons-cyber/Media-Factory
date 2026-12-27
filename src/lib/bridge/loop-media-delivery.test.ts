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

test("PAR TTL never extends past rental or publication expiry", () => {
  const now = 1_700_000_000_000;
  // Rental ends in 30 minutes: PAR dies with it, not after 6 hours.
  assert.equal(parTtlSeconds("MASTER", [now + 30 * 60_000], now), 1800);
  // Earliest cap wins.
  assert.equal(
    parTtlSeconds("MASTER", [now + 5 * 3_600_000, now + 2 * 3_600_000], now),
    7200,
  );
  // Expiry imminent/past: no PAR, caller streams with per-range checks.
  assert.equal(parTtlSeconds("MASTER", [now + 30_000], now), 0);
  assert.equal(parTtlSeconds("MASTER", [now - 1], now), 0);
  // No caps recorded: base TTL.
  assert.equal(parTtlSeconds("MASTER", [null, undefined], now), 6 * 60 * 60);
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
  // Generic OCI type must not mint a PAR even with a role-proven
  // recorded video type and exact size: the browser would receive
  // application/octet-stream direct from OCI and fail with
  // MediaError 4 (Jananam rendition, 2026-12-27). The caller falls
  // through to proxy streaming serving the recorded video type.
  assert.equal(
    parObjectMatchesAsset({
      ...base,
      liveContentType: "application/octet-stream",
    }),
    false,
  );
  assert.equal(
    parObjectMatchesAsset({
      ...base,
      liveContentType: "binary/octet-stream",
    }),
    false,
  );
  assert.equal(
    parObjectMatchesAsset({
      ...base,
      liveByteSize: 123,
      liveContentType: "application/octet-stream",
    }),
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

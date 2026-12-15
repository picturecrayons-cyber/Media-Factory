import test from "node:test";
import assert from "node:assert/strict";
import { isSafeLoopHlsPath, parseLoopHlsPackage, rewriteLoopHlsPlaylist } from "./loop-hls";

const resources = [
  { path: "master.m3u8", assetVersionId: "a-master", kind: "PLAYLIST", version: 1, sha256: "a".repeat(64), byteSize: 500, contentType: "application/vnd.apple.mpegurl", qcCaseId: "qc-1" },
  { path: "720/index.m3u8", assetVersionId: "a-variant", kind: "PLAYLIST", version: 1, sha256: "b".repeat(64), byteSize: 400, contentType: "application/vnd.apple.mpegurl", qcCaseId: "qc-2" },
  { path: "720/init.mp4", assetVersionId: "a-init", kind: "INIT", version: 1, sha256: "c".repeat(64), byteSize: 100, contentType: "video/mp4", qcCaseId: "qc-2" },
  { path: "720/seg-1.m4s", assetVersionId: "a-seg", kind: "SEGMENT", version: 1, sha256: "d".repeat(64), byteSize: 1000, contentType: "video/iso.segment", qcCaseId: "qc-2" },
  { path: "keys/key.bin", assetVersionId: "a-key", kind: "KEY", version: 1, sha256: "e".repeat(64), byteSize: 16, contentType: "application/octet-stream", qcCaseId: "qc-3" },
];
const pkg = parseLoopHlsPackage({ packageVersion: 1, masterPlaylistPath: "master.m3u8", resources }, resources.map((item) => item.assetVersionId));

test("accepts only package-relative HLS paths", () => {
  assert.equal(isSafeLoopHlsPath("720/seg-1.m4s"), true);
  for (const path of ["../secret", "/absolute", "https://origin/x", "a\\b", "seg.m4s?x=1", "%2e%2e/secret", "a//b"]) {
    assert.equal(isSafeLoopHlsPath(path), false, path);
  }
});

test("validates a complete allowlisted package and rejects unlisted assets", () => {
  assert.ok(pkg);
  assert.equal(parseLoopHlsPackage({ packageVersion: 1, masterPlaylistPath: "master.m3u8", resources }, ["a-master"]), null);
  assert.equal(parseLoopHlsPackage({ packageVersion: 1, masterPlaylistPath: "../master.m3u8", resources }, resources.map((item) => item.assetVersionId)), null);
});

test("rewrites variant, init-map, key and segment references to opaque resource routes", () => {
  assert.ok(pkg);
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n720/index.m3u8\n";
  const rewrittenMaster = rewriteLoopHlsPlaylist(master, "master.m3u8", pkg, (id) => `/api/media/hls?resource=${id}`);
  assert.match(rewrittenMaster || "", /resource=a-variant/);
  const variant = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="../keys/key.bin"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4.0,\nseg-1.m4s\n';
  const rewrittenVariant = rewriteLoopHlsPlaylist(variant, "720/index.m3u8", pkg, (id) => `/api/media/hls?resource=${id}`);
  assert.match(rewrittenVariant || "", /resource=a-key/);
  assert.match(rewrittenVariant || "", /resource=a-init/);
  assert.match(rewrittenVariant || "", /resource=a-seg/);
});

test("rejects traversal, absolute origins, unlisted segments and unsupported encryption", () => {
  assert.ok(pkg);
  for (const playlist of [
    "#EXTM3U\n../../private.ts\n",
    "#EXTM3U\nhttps://cdn.example/seg.ts\n",
    "#EXTM3U\nmissing.ts\n",
    '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="keys/key.bin"\n',
  ]) assert.equal(rewriteLoopHlsPlaylist(playlist, "720/index.m3u8", pkg, (id) => id), null);
});

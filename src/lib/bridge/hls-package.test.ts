import assert from "node:assert/strict";
import test from "node:test";
import { rewriteBridgeHlsPlaylist } from "./hls-package.ts";

const resources = [
  { resourceId: "variant_1", relativePath: "hls/720p/index.m3u8", resourceKind: "MANIFEST" as const },
  { resourceId: "seg_001", relativePath: "hls/720p/segment001.ts", resourceKind: "SEGMENT" as const },
];

test("rewrites nested playlist and media references to opaque Bridge resource IDs", () => {
  const result = rewriteBridgeHlsPlaylist(
    "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\n720p/index.m3u8\n",
    "hls/master.m3u8",
    resources,
  );
  assert.equal(result.rewrittenCount, 1);
  assert.match(result.playlist, /__BRIDGE_HLS_RESOURCE__\/variant_1/);
});

test("rewrites URI attributes such as alternate rendition playlists", () => {
  const result = rewriteBridgeHlsPlaylist(
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",URI="720p/index.m3u8"\n#EXTINF:4,\n720p/segment001.ts\n',
    "hls/master.m3u8",
    resources,
  );
  assert.equal(result.rewrittenCount, 2);
  assert.match(result.playlist, /URI="__BRIDGE_HLS_RESOURCE__\/variant_1"/);
  assert.match(result.playlist, /__BRIDGE_HLS_RESOURCE__\/seg_001/);
});

test("rejects external URLs, traversal and unregistered paths", () => {
  for (const reference of [
    "https://evil.example/segment.ts",
    "../../outside.ts",
    "missing.ts",
    "//evil.example/segment.ts",
  ]) {
    assert.throws(() => rewriteBridgeHlsPlaylist("#EXTM3U\n#EXTINF:4,\n" + reference, "hls/master.m3u8", resources));
  }
});

test("rejects unsupported encryption key references", () => {
  assert.throws(() => rewriteBridgeHlsPlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nsegment.ts\n',
    "hls/master.m3u8",
    resources,
  ), /Encrypted HLS key URIs/);
});

test("rejects malformed manifests and duplicate registry paths", () => {
  assert.throws(() => rewriteBridgeHlsPlaylist("not a playlist", "hls/master.m3u8", resources));
  assert.throws(() => rewriteBridgeHlsPlaylist("#EXTM3U\nsegment.ts", "hls/master.m3u8", [
    ...resources,
    { resourceId: "duplicate", relativePath: "hls/720p/segment001.ts", resourceKind: "SEGMENT" as const },
  ]));
});

test("rejects a manifest URI mapped to a media segment", () => {
  assert.throws(() => rewriteBridgeHlsPlaylist(
    "#EXTM3U\\n#EXT-X-STREAM-INF:BANDWIDTH=1000\\n720p/segment001.ts\\n",
    "hls/master.m3u8",
    resources,
  ), /resource kind does not match/);
});

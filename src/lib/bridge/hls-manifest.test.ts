import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { rewriteHlsManifestToResourceMarkers } from "./hls-manifest.ts";

const resources = [
  { resource_id: "variant_720", relative_path: "hls/variant/720p.m3u8" },
  { resource_id: "segment_001", relative_path: "hls/variant/seg-001.ts" },
  { resource_id: "segment_002", relative_path: "hls/variant/seg-002.ts" },
  { resource_id: "init_720", relative_path: "hls/variant/init.mp4" },
  { resource_id: "en_audio", relative_path: "hls/audio/en.m3u8" },
];

describe("Bridge HLS manifest resource mapping", () => {
  it("rewrites playlist lines and URI attributes to opaque registered IDs", () => {
    const input = [
      "#EXTM3U",
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="../audio/en.m3u8"',
      "#EXTINF:6.0,",
      "seg-001.ts",
      "#EXTINF:6.0,",
      "seg-002.ts",
    ].join("\n");

    assert.equal(rewriteHlsManifestToResourceMarkers(input, "hls/variant/720p.m3u8", resources), [
      "#EXTM3U",
      '#EXT-X-MAP:URI="bridge-resource://init_720"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="bridge-resource://en_audio"',
      "#EXTINF:6.0,",
      "bridge-resource://segment_001",
      "#EXTINF:6.0,",
      "bridge-resource://segment_002",
    ].join("\n"));
  });

  it("rejects external, absolute, traversal, query and unregistered URIs", () => {
    for (const uri of [
      "https://evil.example/segment.ts",
      "//evil.example/segment.ts",
      "/hls/segment.ts",
      "../../../outside.ts",
      "segment.ts?token=1",
      "missing.ts",
    ]) {
      assert.throws(() => rewriteHlsManifestToResourceMarkers(
        "#EXTM3U\n#EXTINF:6,\n" + uri,
        "hls/variant/720p.m3u8",
        resources,
      ));
    }
  });

  it("rejects malformed and oversized playlists", () => {
    assert.throws(() => rewriteHlsManifestToResourceMarkers("not a playlist", "hls/a.m3u8", resources));
    assert.throws(() => rewriteHlsManifestToResourceMarkers("#EXTM3U" + "x".repeat(2_000_001), "hls/a.m3u8", resources));
  });
});


describe("Bridge HLS package entrypoint resolution", () => {
  it("resolves the stable master alias only to one registered entrypoint", async () => {
    const { resolveHlsPackageResource } = await import("./hls-manifest.ts");
    const packageResources = [
      { resource_id: "manifest_main", is_entrypoint: true },
      { resource_id: "variant_720", is_entrypoint: false },
    ];
    assert.equal(resolveHlsPackageResource("master", packageResources)?.resource_id, "manifest_main");
    assert.equal(resolveHlsPackageResource("variant_720", packageResources)?.resource_id, "variant_720");
  });

  it("fails closed when the entrypoint is missing or ambiguous", async () => {
    const { resolveHlsPackageResource } = await import("./hls-manifest.ts");
    assert.equal(resolveHlsPackageResource("master", []), undefined);
    assert.equal(resolveHlsPackageResource("master", [
      { resource_id: "one", is_entrypoint: true },
      { resource_id: "two", is_entrypoint: true },
    ]), undefined);
  });
});

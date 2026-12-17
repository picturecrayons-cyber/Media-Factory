import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildHlsResourceManifest } from "./bridge-hls-package.mjs";

test("HLS manifest includes stable resource IDs, SHA-256 and exactly one master entrypoint", async () => {
  const root = await mkdtemp(join(tmpdir(), "bridge-hls-test-"));
  try {
    await mkdir(join(root, "segments"));
    await writeFile(join(root, "master.m3u8"), '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6.0,\nsegments/segment_00000.m4s\n#EXT-X-ENDLIST\n');
    await writeFile(join(root, "init.mp4"), Buffer.from("init-segment"));
    await writeFile(join(root, "segments", "segment_00000.m4s"), Buffer.from("media-segment"));
    const manifest = await buildHlsResourceManifest(root);
    assert.equal(manifest.packaging.format, "HLS");
    assert.equal(manifest.resources.filter((resource) => resource.isEntrypoint).length, 1);
    assert.equal(manifest.resources.find((resource) => resource.resourceId === "master").relativePath, "master.m3u8");
    assert.ok(manifest.resources.every((resource) => /^[a-f0-9]{64}$/.test(resource.sha256)));
    assert.equal(manifest.totals.resourceCount, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("HLS manifest rejects incomplete output", async () => {
  const root = await mkdtemp(join(tmpdir(), "bridge-hls-empty-"));
  try {
    await assert.rejects(() => buildHlsResourceManifest(root), /incomplete/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

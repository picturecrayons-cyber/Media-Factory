import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const script = path.resolve("scripts/filmhub-delivery-manifest.mjs");

test("creates a DIT-compatible manifest with SHA-256 for supported delivery assets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "filmhub-package-"));
  try {
    await mkdir(path.join(root, "captions"));
    await writeFile(path.join(root, "main.mp4"), Buffer.from("test-video"));
    await writeFile(path.join(root, "captions", "en.srt"), "1\n00:00:00,000 --> 00:00:01,000\nTest\n");
    const output = path.join(root, "manifest.json");
    const run = spawnSync(process.execPath, [script, root, "--output", output], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(await readFile(output, "utf8"));
    assert.equal(manifest.source, "FILMHUB_AUTHORIZED_DELIVERY");
    assert.equal(manifest.fileCount, 2);
    assert.match(manifest.manifestSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(manifest.files.map((file) => file.relativePath), ["captions/en.srt", "main.mp4"]);
    for (const file of manifest.files) assert.match(file.sha256, /^[a-f0-9]{64}$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects unsupported files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "filmhub-package-"));
  try {
    await writeFile(path.join(root, "payload.exe"), "not a media asset");
    const run = spawnSync(process.execPath, [script, root, "--output", path.join(root, "manifest.json")], { encoding: "utf8" });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Unsupported file type/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects symlinks", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "filmhub-package-"));
  try {
    const target = path.join(root, "source.mp4");
    await writeFile(target, "video");
    await symlink(target, path.join(root, "linked.mp4"));
    const run = spawnSync(process.execPath, [script, root, "--output", path.join(root, "manifest.json")], { encoding: "utf8" });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Symlinks are not allowed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

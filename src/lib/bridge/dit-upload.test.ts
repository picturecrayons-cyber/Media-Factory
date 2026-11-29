import assert from "node:assert/strict";
import test from "node:test";
import { ditManifestDigest, ditManifestFilesMatch, ditManifestTotals, normalizeDitFiles } from "./dit-manifest.ts";
import {
  DIT_MAX_FILE_SIZE,
  DIT_MULTIPART_PART_SIZE,
  DIT_MULTIPART_THRESHOLD,
  ditMultipartPartCount,
  ditMultipartPartSlice,
  validateDitMultipartSize,
} from "./dit-upload.ts";

const digest = "a".repeat(64);

test("DIT manifest normalizes paths and produces an order-independent digest", () => {
  const files = [
    { relativePath: "B/clip.mov", byteSize: 20, sha256: digest },
    { relativePath: "A/clip.mov", byteSize: 10, sha256: digest },
  ];
  const normalized = normalizeDitFiles(files);
  assert.deepEqual(normalized.map((file) => file.relativePath), ["A/clip.mov", "B/clip.mov"]);
  assert.equal(ditManifestDigest(files), ditManifestDigest([...files].reverse()));
  assert.deepEqual(ditManifestTotals(normalized), { fileCount: 2, totalBytes: 30 });
});

test("DIT manifest rejects traversal, absolute paths and case-colliding paths", () => {
  for (const relativePath of ["../outside.mov", "/absolute.mov", "C:/camera.mov", "A/../clip.mov"]) {
    assert.throws(() => normalizeDitFiles([{ relativePath, byteSize: 1, sha256: digest }]));
  }
  assert.throws(() => normalizeDitFiles([
    { relativePath: "A/Clip.mov", byteSize: 1, sha256: digest },
    { relativePath: "a/clip.mov", byteSize: 1, sha256: digest },
  ]), /Duplicate or case-colliding path/);
});

test("DIT manifest rejects invalid checksums and unsafe byte sizes", () => {
  assert.throws(() => normalizeDitFiles([{ relativePath: "clip.mov", byteSize: -1, sha256: digest }]));
  assert.throws(() => normalizeDitFiles([{ relativePath: "clip.mov", byteSize: 1, sha256: "not-a-hash" }]));
});

test("DIT multipart sizing stays within OCI's 10,000-part limit at the 200 GiB cap", () => {
  validateDitMultipartSize(DIT_MAX_FILE_SIZE);
  assert.ok(ditMultipartPartCount(DIT_MAX_FILE_SIZE) <= 10_000);
  assert.equal(DIT_MULTIPART_PART_SIZE, 64 * 1024 * 1024);
  assert.equal(DIT_MULTIPART_THRESHOLD, 512 * 1024 * 1024);
});

test("DIT multipart slices cover the file without gaps or overlap", () => {
  const size = DIT_MULTIPART_PART_SIZE * 2 + 123;
  assert.equal(ditMultipartPartCount(size), 3);
  assert.deepEqual(ditMultipartPartSlice(size, 1), { start: 0, end: DIT_MULTIPART_PART_SIZE });
  assert.deepEqual(ditMultipartPartSlice(size, 3), { start: DIT_MULTIPART_PART_SIZE * 2, end: size });
  assert.throws(() => ditMultipartPartSlice(size, 4), /outside the upload range/);
});

test("DIT multipart validation rejects files above the configured per-file limit", () => {
  assert.throws(() => validateDitMultipartSize(DIT_MAX_FILE_SIZE + 1), /200 GiB/);
});

test("physical HDD manifest must match every source path, byte count and SHA-256", () => {
  const source = [
    { relativePath: "A/clip.mov", byteSize: 100, sha256: "a".repeat(64) },
    { relativePath: "B/audio.wav", byteSize: 25, sha256: "b".repeat(64) },
  ];
  assert.equal(ditManifestFilesMatch(source, [...source].reverse()), true);
  assert.equal(ditManifestFilesMatch(source, [source[0]!, { ...source[1]!, byteSize: 26 }]), false);
  assert.equal(ditManifestFilesMatch(source, [source[0]!, { ...source[1]!, sha256: "c".repeat(64) }]), false);
  assert.equal(ditManifestFilesMatch(source, [source[0]!, { ...source[1]!, relativePath: "B/renamed.wav" }]), false);
  assert.equal(ditManifestFilesMatch(source, source.slice(0, 1)), false);
});

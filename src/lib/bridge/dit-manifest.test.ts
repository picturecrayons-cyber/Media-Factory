import test from "node:test";
import assert from "node:assert/strict";
import { ditManifestDigest, ditManifestTotals, normalizeDitFiles } from "./dit-manifest.ts";

const hashA = "a".repeat(64);
const hashB = "b".repeat(64);

test("normalizes and sorts file paths before hashing", () => {
  const input = [
    { relativePath: "B/clip.mov", byteSize: 22, sha256: hashB },
    { relativePath: "A/clip.mov", byteSize: 11, sha256: hashA },
  ];
  const normalized = normalizeDitFiles(input);
  assert.deepEqual(normalized.map((file) => file.relativePath), ["A/clip.mov", "B/clip.mov"]);
  assert.equal(ditManifestDigest(input), ditManifestDigest([...input].reverse()));
  assert.deepEqual(ditManifestTotals(normalized), { fileCount: 2, totalBytes: 33 });
});

test("rejects traversal, absolute paths, and duplicate/case-colliding paths", () => {
  assert.throws(() => normalizeDitFiles([{ relativePath: "../outside.mov", byteSize: 1, sha256: hashA }]), /Unsafe relative path/);
  assert.throws(() => normalizeDitFiles([{ relativePath: "/volume/clip.mov", byteSize: 1, sha256: hashA }]), /Unsafe relative path/);
  assert.throws(() => normalizeDitFiles([
    { relativePath: "A/Clip.mov", byteSize: 1, sha256: hashA },
    { relativePath: "a/clip.mov", byteSize: 1, sha256: hashA },
  ]), /Duplicate or case-colliding/);
});

test("rejects malformed checksums, sizes, empty manifests and excessive file counts", () => {
  assert.throws(() => normalizeDitFiles([]), /contains no files/);
  assert.throws(() => normalizeDitFiles([{ relativePath: "clip.mov", byteSize: -1, sha256: hashA }]), /Invalid byte size/);
  assert.throws(() => normalizeDitFiles([{ relativePath: "clip.mov", byteSize: 1, sha256: "bad" }]), /Invalid SHA-256/);
  assert.throws(() => normalizeDitFiles(Array.from({ length: 10001 }, (_, i) => ({
    relativePath: `file-${i}.mov`, byteSize: 1, sha256: hashA,
  }))), /10,000 files/);
});

test("rejects unsafe aggregate sizes", () => {
  assert.throws(() => ditManifestTotals([
    { relativePath: "a.mov", byteSize: Number.MAX_SAFE_INTEGER, sha256: hashA },
    { relativePath: "b.mov", byteSize: 1, sha256: hashB },
  ]), /safe integer limit/);
});


test("detects missing, extra, byte-size and checksum differences against the registered manifest", () => {
  const registered = [
    { relativePath: "A/master.mov", byteSize: 5_000_000_000, sha256: hashA },
    { relativePath: "A/audio.wav", byteSize: 128, sha256: hashB },
  ];
  const exact = normalizeDitFiles(registered);
  assert.equal(ditManifestDigest(exact), ditManifestDigest(registered));

  const missing = normalizeDitFiles([registered[0]]);
  assert.notEqual(ditManifestDigest(missing), ditManifestDigest(exact));

  const extra = normalizeDitFiles([
    ...registered,
    { relativePath: "A/extra.txt", byteSize: 1, sha256: hashA },
  ]);
  assert.notEqual(ditManifestDigest(extra), ditManifestDigest(exact));

  const wrongSize = normalizeDitFiles([
    { ...registered[0], byteSize: 4_999_999_999 },
    registered[1],
  ]);
  assert.notEqual(ditManifestDigest(wrongSize), ditManifestDigest(exact));

  const wrongHash = normalizeDitFiles([
    { ...registered[0], sha256: hashB },
    registered[1],
  ]);
  assert.notEqual(ditManifestDigest(wrongHash), ditManifestDigest(exact));
});

test("accepts large-file metadata within safe integer limits without reading media into memory", () => {
  const large = normalizeDitFiles([
    { relativePath: "CAM_A/feature_master.mxf", byteSize: 8_000_000_000, sha256: hashA },
  ]);
  assert.equal(ditManifestTotals(large).totalBytes, 8_000_000_000);
  assert.match(ditManifestDigest(large), /^[a-f0-9]{64}$/);
});

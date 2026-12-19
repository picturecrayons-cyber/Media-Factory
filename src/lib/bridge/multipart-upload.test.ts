import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_UPLOAD_BYTES,
  MULTIPART_PART_SIZE,
  partSizeFor,
  plainUploadError,
  loadedBytes,
  multipartTargetAllowed,
  nextPart,
  partCount,
  partSlice,
  sameUploadFile,
} from "./multipart-upload.ts";

test("a film master splits into 16 MiB parts and keeps a short last part", () => {
  const size = MULTIPART_PART_SIZE * 2 + 10;
  assert.equal(partCount(size), 3);
  assert.deepEqual(partSlice(size, 3), { start: MULTIPART_PART_SIZE * 2, end: size });
  assert.equal(nextPart([1, 3], 3), 2);
  assert.equal(nextPart([1, 2, 3], 3), null);
  assert.equal(loadedBytes([1, 2], size), MULTIPART_PART_SIZE * 2);
});

test("resume only matches the same file", () => {
  const session = { fileName: "film.mp4", fileSize: 100, lastModified: 5 };
  assert.equal(sameUploadFile(session, { name: "film.mp4", size: 100, lastModified: 5 }), true);
  assert.equal(sameUploadFile(session, { name: "film.mp4", size: 101, lastModified: 5 }), false);
});

test("multipart commit target must be the asset object in the configured region", () => {
  const key = "bridge/owner/title/master/film.mp4";
  const good = `https://objectstorage.ap-mumbai-1.oraclecloud.com/p/token/n/ns/b/bucket/u/${key}/id/upload/`;
  assert.equal(multipartTargetAllowed(good, "ap-mumbai-1", key), true);
  assert.equal(multipartTargetAllowed(good, "us-phoenix-1", key), false);
  assert.equal(multipartTargetAllowed("https://example.com/p/token/u/film/id/upload/", "ap-mumbai-1", key), false);
  assert.equal(multipartTargetAllowed(`${good}?x=1`, "ap-mumbai-1", key), false);
});

test("a master over 200 GiB fits the limit and the OCI part ceiling", () => {
  const master = 260 * 1024 * 1024 * 1024;
  assert.ok(master < MAX_UPLOAD_BYTES);
  const partSize = partSizeFor(master);
  assert.ok(partCount(master, partSize) <= 9000);
  assert.equal(partSizeFor(4 * 1024 * 1024 * 1024), MULTIPART_PART_SIZE);
  assert.ok(partCount(MAX_UPLOAD_BYTES, partSizeFor(MAX_UPLOAD_BYTES)) <= 9000);
});

test("raw validation JSON becomes a plain owner message", () => {
  const raw = JSON.stringify([{ origin: "number", code: "too_big", maximum: 214748364800, inclusive: true, path: ["byteSize"], message: "Too big" }]);
  const plain = plainUploadError(raw);
  assert.match(plain, /too large for Bridge upload \(maximum 500 GB\)/);
  assert.doesNotMatch(plain, /byteSize|\{/);
  assert.equal(plainUploadError("Connection dropped."), "Connection dropped.");
});

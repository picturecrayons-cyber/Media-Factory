import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assetKindIssues,
  classifyAsset,
  formatBytes,
  summarizeTitleAssets,
} from "./asset-reconciliation.ts";

const title = { id: "t1", name: "Pranayam 1947", master_key: "titles/t1/master.mp4", poster_key: "titles/t1/poster.jpg" };

test("unverified master with size is UNVERIFIED, null size is INCOMPLETE", () => {
  assert.equal(classifyAsset({ id: "a1", title_id: "t1", kind: "master", s3_key: "titles/t1/other.mp4", byte_size: 2490000000 }, title), "UNVERIFIED");
  assert.equal(classifyAsset({ id: "a2", title_id: "t1", kind: "master", s3_key: "titles/t1/x.mp4", byte_size: null }, title), "INCOMPLETE");
});

test("sealed upload and canonical pointer are recognised, .verified substring alone is not", () => {
  assert.equal(classifyAsset({ id: "a3", title_id: "t1", kind: "master", s3_key: "titles/t1/m.mp4.verified/a3", byte_size: 10 }, title), "SEALED_UPLOAD");
  assert.equal(classifyAsset({ id: "a4", title_id: "t1", kind: "master", s3_key: "titles/t1/master.mp4", byte_size: 10 }, title), "CANONICAL_POINTER");
  assert.equal(classifyAsset({ id: "a5", title_id: "t1", kind: "master", s3_key: "titles/t1/m.verified/other", byte_size: 10 }, title), "UNVERIFIED");
});

test("summary flags QC block and next step; jpeg censor scan is not an issue", () => {
  const [summary] = summarizeTitleAssets([title], [
    { id: "a1", title_id: "t1", kind: "master", s3_key: "titles/t1/other.mp4", byte_size: 2490000000, content_type: "video/mp4" },
    { id: "a6", title_id: "t1", kind: "poster", s3_key: "titles/t1/poster.jpg.verified/a6", byte_size: 100, content_type: "image/jpeg" },
    { id: "a7", title_id: "t1", kind: "censor_certificate", s3_key: "titles/t1/c.jpg", byte_size: 100, content_type: "image/jpeg" },
  ]);
  assert.equal(summary.qcReady, false);
  assert.match(summary.nextStep, /Master is not verified/);
  assert.deepEqual(assetKindIssues({ kind: "censor_certificate", content_type: "image/jpeg", byte_size: 1 }), []);
  assert.equal(formatBytes(2490000000), "2.32 GB");
});

test("qcReady follows the enforced sealed-pointer gate, not provenance alone", () => {
  const sealed = { id: "t2", name: "Sealed", master_key: "titles/t2/m.mp4.verified/m1", poster_key: "titles/t2/p.jpg.verified/p1" };
  const [ok] = summarizeTitleAssets([sealed], [
    { id: "m1", title_id: "t2", kind: "master", s3_key: "titles/t2/m.mp4", byte_size: 10 },
    { id: "p1", title_id: "t2", kind: "poster_vertical", s3_key: "titles/t2/p.jpg", byte_size: 10 },
  ]);
  assert.equal(ok.qcReady, true);
  const [horizontalOnly] = summarizeTitleAssets([sealed], [
    { id: "m1", title_id: "t2", kind: "master", s3_key: "titles/t2/m.mp4", byte_size: 10 },
    { id: "p1", title_id: "t2", kind: "poster_horizontal", s3_key: "titles/t2/p.jpg", byte_size: 10 },
  ]);
  assert.equal(horizontalOnly.qcReady, false);
});

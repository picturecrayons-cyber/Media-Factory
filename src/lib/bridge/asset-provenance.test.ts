import assert from "node:assert/strict";
import test from "node:test";
import {
  assetObjectKey,
  hasDitProvenance,
  isPublishableAsset,
  isSealedUploadAsset,
  needsLiveOciVerification,
} from "./asset-provenance.ts";

const base = {
  byte_size: 100,
  storage_business_state: "ACTIVE",
  restore_state: "READY",
  legal_hold: false,
  commercial_hold: false,
};

test("DIT-mirrored provenance is publishable without live re-verification", () => {
  const asset = {
    ...base,
    id: "a1",
    s3_key: "sealed/master",
    verified_object_key: "sealed/master",
    storage_provider: "OCI",
    storage_bucket: "primary",
    storage_verified_at: "2026-01-01T00:00:00.000Z",
    checksum_sha256: "a".repeat(64),
  };
  assert.equal(hasDitProvenance(asset), true);
  assert.equal(isPublishableAsset(asset), true);
  assert.equal(needsLiveOciVerification(asset), false);
  assert.equal(assetObjectKey(asset), "sealed/master");
});

test("sealed owner upload without DIT columns is publishable, live-verified at publish", () => {
  const asset = {
    ...base,
    id: "asset-123",
    s3_key: "titles/t1/master.mp4.verified/asset-123",
    verified_object_key: null,
    storage_provider: null,
    storage_bucket: null,
    storage_verified_at: null,
    checksum_sha256: null,
  };
  assert.equal(hasDitProvenance(asset), false);
  assert.equal(isSealedUploadAsset(asset), true);
  assert.equal(isPublishableAsset(asset), true);
  assert.equal(needsLiveOciVerification(asset), true);
  assert.equal(assetObjectKey(asset), "titles/t1/master.mp4.verified/asset-123");
});

test("legacy verified asset needs live OCI verification; holds and empty rows fail", () => {
  const legacy = { ...base, id: "a2", s3_key: "legacy/poster.jpg" };
  assert.equal(isPublishableAsset(legacy), true);
  assert.equal(needsLiveOciVerification(legacy), true);
  assert.equal(isPublishableAsset({ ...legacy, byte_size: null }), false);
  assert.equal(isPublishableAsset({ ...legacy, legal_hold: true }), false);
  assert.equal(isPublishableAsset({ ...legacy, storage_business_state: "ARCHIVED" }), false);
  assert.equal(isPublishableAsset(undefined), false);
});

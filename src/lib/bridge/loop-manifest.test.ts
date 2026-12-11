import test from "node:test";
import assert from "node:assert/strict";
import {
  isLoopCatalogManifestConsistent,
  isLoopManifestBoundToPublication,
  parseLoopDestinationManifest,
  resolveLoopManifestAsset,
} from "./loop-manifest";

const masterId = "master-version-1";
const posterId = "poster-version-2";
const masterQc = "qc-master";
const posterQc = "qc-poster";
const metadata = {
  manifestVersion: 1,
  destination: "CRAYONS_LOOP",
  titleId: "bridge-title",
  loopTitleId: "loop-title",
  rightsGrantId: "grant-1",
  titleLicenseId: "license-1",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  exploitationModels: ["TVOD"],
  windowStart: "2026-01-01T00:00:00.000Z",
  windowEnd: "2031-01-01T00:00:00.000Z",
  qcCaseIds: [masterQc, posterQc],
  assetVersionIds: [masterId, posterId],
  assets: [
    { role: "MASTER", assetVersionId: masterId, version: 1, sha256: "a".repeat(64), byteSize: 1000, qcCaseId: masterQc },
    { role: "POSTER", assetVersionId: posterId, version: 2, sha256: "b".repeat(64), byteSize: 200, qcCaseId: posterQc },
  ],
};

test("resolves only exact role assets included in the authorized package", () => {
  const manifest = parseLoopDestinationManifest(metadata, [masterId, posterId]);
  assert.ok(manifest);
  assert.equal(resolveLoopManifestAsset(manifest, "MASTER")?.assetVersionId, masterId);
  assert.equal(resolveLoopManifestAsset(manifest, "POSTER")?.assetVersionId, posterId);
  assert.equal(resolveLoopManifestAsset(manifest, "TRAILER"), null);
});

test("rejects manifest assets absent from package version IDs or QC approvals", () => {
  assert.equal(parseLoopDestinationManifest(metadata, [masterId]), null);
  const badQc = {
    ...metadata,
    assets: metadata.assets.map((asset) => asset.role === "POSTER" ? { ...asset, qcCaseId: "unlisted-qc" } : asset),
  };
  assert.equal(parseLoopDestinationManifest(badQc, [masterId, posterId]), null);
});

test("rejects invalid checksums, duplicate roles, and invalid manifest windows", () => {
  const badChecksum = { ...metadata, assets: metadata.assets.map((asset) => asset.role === "MASTER" ? { ...asset, sha256: "not-a-hash" } : asset) };
  assert.equal(parseLoopDestinationManifest(badChecksum, [masterId, posterId]), null);
  const duplicateRole = { ...metadata, assets: [...metadata.assets, { ...metadata.assets[0], assetVersionId: "another-master", qcCaseId: "qc-extra" }], qcCaseIds: [...metadata.qcCaseIds, "qc-extra"] };
  assert.equal(parseLoopDestinationManifest(duplicateRole, [masterId, posterId, "another-master"]), null);
  const badWindow = { ...metadata, windowEnd: metadata.windowStart };
  assert.equal(parseLoopDestinationManifest(badWindow, [masterId, posterId]), null);
});

test("binds the manifest to exact title, grant, licence, dimensions and window", () => {
  const manifest = parseLoopDestinationManifest(metadata, [masterId, posterId]);
  assert.ok(manifest);
  assert.equal(isLoopManifestBoundToPublication(manifest, {
    titleId: "bridge-title",
    loopTitleId: "loop-title",
    rightsGrantId: "grant-1",
    titleLicenseId: "license-1",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    exploitationModels: ["TVOD"],
    windowStart: "2026-01-01T00:00:00.000Z",
    windowEnd: "2031-01-01T00:00:00.000Z",
  }), true);
  assert.equal(isLoopManifestBoundToPublication(manifest, {
    titleId: "bridge-title",
    loopTitleId: "loop-title",
    rightsGrantId: "grant-1",
    titleLicenseId: "different-license",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    exploitationModels: ["TVOD"],
    windowStart: "2026-01-01T00:00:00.000Z",
    windowEnd: "2031-01-01T00:00:00.000Z",
  }), false);
});

test("requires Loop catalog metadata to carry the same versioned manifest", () => {
  const manifest = parseLoopDestinationManifest(metadata, [masterId, posterId]);
  assert.ok(manifest);
  assert.equal(isLoopCatalogManifestConsistent({
    source: "crayons-bridge-master-distribution",
    manifestVersion: 1,
    titleId: "bridge-title",
    titleLicenseId: "license-1",
    rightsGrantId: "grant-1",
    loopTitleId: "loop-title",
    assetVersionIds: [masterId, posterId],
    qcCaseIds: [masterQc, posterQc],
  }, manifest), true);
  assert.equal(isLoopCatalogManifestConsistent({
    source: "crayons-bridge-master-distribution",
    manifestVersion: 1,
    titleLicenseId: "license-1",
    rightsGrantId: "grant-1",
    loopTitleId: "loop-title",
    assetVersionIds: [masterId],
    qcCaseIds: [masterQc, posterQc],
  }, manifest), false);
});

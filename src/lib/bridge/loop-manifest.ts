import { parseLoopHlsPackage, type LoopHlsPackage } from "./loop-hls.ts";

export type LoopManifestAsset = {
  role: "MASTER" | "POSTER" | "TRAILER";
  assetVersionId: string;
  version: number;
  sha256: string;
  byteSize: number;
  qcCaseId: string;
};

export type LoopDestinationManifest = {
  manifestVersion: number;
  destination: "CRAYONS_LOOP";
  titleId: string;
  loopTitleId: string;
  rightsGrantId: string;
  titleLicenseId: string;
  territories: string[];
  languages: string[];
  exploitationModels: string[];
  windowStart: string;
  windowEnd: string;
  qcCaseIds: string[];
  assetVersionIds: string[];
  assets: LoopManifestAsset[];
  hlsPackage?: LoopHlsPackage;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(nonEmptyString);
}

function sameSet(left: string[], right: string[]): boolean {
  return left.length === right.length &&
    [...left].sort().every((value, index) => value === [...right].sort()[index]);
}

function sameInstant(left: string, right: string): boolean {
  const a = new Date(left).getTime();
  const b = new Date(right).getTime();
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

export function parseLoopDestinationManifest(
  metadata: unknown,
  packageAssetVersionIds: unknown,
): LoopDestinationManifest | null {
  if (!isRecord(metadata) || !Array.isArray(packageAssetVersionIds)) return null;
  const packageIds = packageAssetVersionIds.filter(nonEmptyString);
  if (packageIds.length !== packageAssetVersionIds.length) return null;
  if (
    metadata.manifestVersion !== 1 ||
    metadata.destination !== "CRAYONS_LOOP" ||
    !nonEmptyString(metadata.titleId) ||
    !nonEmptyString(metadata.loopTitleId) ||
    !nonEmptyString(metadata.rightsGrantId) ||
    !nonEmptyString(metadata.titleLicenseId) ||
    !stringArray(metadata.territories) ||
    !stringArray(metadata.languages) ||
    !stringArray(metadata.exploitationModels) ||
    !nonEmptyString(metadata.windowStart) ||
    !nonEmptyString(metadata.windowEnd) ||
    !stringArray(metadata.qcCaseIds) ||
    !stringArray(metadata.assetVersionIds) ||
    !sameSet(metadata.assetVersionIds, packageIds) ||
    !Array.isArray(metadata.assets)
  ) return null;

  const start = new Date(metadata.windowStart).getTime();
  const end = new Date(metadata.windowEnd).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;

  const assets: LoopManifestAsset[] = [];
  const roles = new Set<string>();
  for (const raw of metadata.assets) {
    if (!isRecord(raw) ||
        (raw.role !== "MASTER" && raw.role !== "POSTER" && raw.role !== "TRAILER") ||
        !nonEmptyString(raw.assetVersionId) ||
        !Number.isSafeInteger(raw.version) || Number(raw.version) < 1 ||
        !nonEmptyString(raw.sha256) || !/^[a-f0-9]{64}$/i.test(raw.sha256) ||
        !Number.isSafeInteger(raw.byteSize) || Number(raw.byteSize) <= 0 ||
        !nonEmptyString(raw.qcCaseId) ||
        !packageIds.includes(raw.assetVersionId) ||
        !metadata.qcCaseIds.includes(raw.qcCaseId) ||
        roles.has(raw.role)
    ) return null;
    roles.add(raw.role);
    assets.push({
      role: raw.role,
      assetVersionId: raw.assetVersionId,
      version: Number(raw.version),
      sha256: raw.sha256.toLowerCase(),
      byteSize: Number(raw.byteSize),
      qcCaseId: raw.qcCaseId,
    });
  }
  if (!assets.some((asset) => asset.role === "MASTER") ||
      !assets.some((asset) => asset.role === "POSTER")) return null;

  const hlsRaw = isRecord(metadata.hlsPackage) ? metadata.hlsPackage : null;
  const hlsResourceIds = hlsRaw && Array.isArray(hlsRaw.resources)
    ? hlsRaw.resources.map((resource) => isRecord(resource) ? resource.assetVersionId : null)
    : [];
  const hlsPackage = hlsRaw ? parseLoopHlsPackage(hlsRaw, hlsResourceIds) : null;
  if (hlsRaw && !hlsPackage) return null;
  const allAssetIds = [...assets.map((asset) => asset.assetVersionId), ...(hlsPackage?.resources.map((resource) => resource.assetVersionId) ?? [])];
  const allQcCaseIds = [...assets.map((asset) => asset.qcCaseId), ...(hlsPackage?.resources.map((resource) => resource.qcCaseId) ?? [])];
  if (!sameSet(allAssetIds, metadata.assetVersionIds) || !sameSet(allQcCaseIds, metadata.qcCaseIds)) return null;

  return {
    manifestVersion: 1,
    destination: "CRAYONS_LOOP",
    titleId: metadata.titleId,
    loopTitleId: metadata.loopTitleId,
    rightsGrantId: metadata.rightsGrantId,
    titleLicenseId: metadata.titleLicenseId,
    territories: metadata.territories,
    languages: metadata.languages,
    exploitationModels: metadata.exploitationModels,
    windowStart: metadata.windowStart,
    windowEnd: metadata.windowEnd,
    qcCaseIds: metadata.qcCaseIds,
    assetVersionIds: metadata.assetVersionIds,
    assets,
    ...(hlsPackage ? { hlsPackage } : {}),
  };
}

export function resolveLoopManifestAsset(
  manifest: LoopDestinationManifest | null,
  role: LoopManifestAsset["role"],
): LoopManifestAsset | null {
  return manifest?.assets.find((asset) => asset.role === role) ?? null;
}

export function isLoopManifestBoundToPublication(
  manifest: LoopDestinationManifest | null,
  expected: {
    titleId: string;
    loopTitleId: string;
    rightsGrantId: string;
    titleLicenseId: string;
    territories: string[];
    languages: string[];
    exploitationModels: string[];
    windowStart: string;
    windowEnd: string;
  },
): boolean {
  return Boolean(
    manifest &&
    manifest.titleId === expected.titleId &&
    manifest.loopTitleId === expected.loopTitleId &&
    manifest.rightsGrantId === expected.rightsGrantId &&
    manifest.titleLicenseId === expected.titleLicenseId &&
    sameSet(manifest.territories, expected.territories) &&
    sameSet(manifest.languages, expected.languages) &&
    sameSet(manifest.exploitationModels, expected.exploitationModels) &&
    sameInstant(manifest.windowStart, expected.windowStart) &&
    sameInstant(manifest.windowEnd, expected.windowEnd)
  );
}

export function isLoopCatalogManifestConsistent(
  loopMetadata: unknown,
  manifest: LoopDestinationManifest | null,
): boolean {
  if (!isRecord(loopMetadata) || !manifest || loopMetadata.manifestVersion !== manifest.manifestVersion) return false;
  if (
    loopMetadata.titleId !== manifest.titleId ||
    loopMetadata.titleLicenseId !== manifest.titleLicenseId ||
    loopMetadata.rightsGrantId !== manifest.rightsGrantId ||
    loopMetadata.loopTitleId !== manifest.loopTitleId ||
    loopMetadata.source !== "crayons-bridge-master-distribution" ||
    !Array.isArray(loopMetadata.assetVersionIds) ||
    !Array.isArray(loopMetadata.qcCaseIds)
  ) return false;
  return sameSet(
    loopMetadata.assetVersionIds.filter(nonEmptyString),
    manifest.assetVersionIds,
  ) && loopMetadata.assetVersionIds.length === manifest.assetVersionIds.length &&
    sameSet(loopMetadata.qcCaseIds.filter(nonEmptyString), manifest.qcCaseIds) &&
    loopMetadata.qcCaseIds.length === manifest.qcCaseIds.length;
}

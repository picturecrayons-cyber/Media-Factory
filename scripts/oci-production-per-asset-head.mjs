import { createHash, createPrivateKey, createPublicKey, createSign } from "node:crypto";
import { writeFile } from "node:fs/promises";

const EXPECTED_BUCKET = "bucket-20260526-1544";
const EXPECTED_REGION = "ap-mumbai-1";
const EXPECTED_RECORDS = 84;
const EXPECTED_MANIFEST_SHA256 = "bececfc5446f1f74f6219c7cba99768a32bae7cb173c32347ded566b590e552a";
const MAX_MANIFEST_BYTES = 48 * 1024;
const CONCURRENCY = 4;

const ALLOWED_TITLE_IDS = new Set([
  "bridge-oci-e2e-7be3ab166df28709",
  "6780261a11a08d91eff591d3e45a9e7b",
  "518bf0368deafaae8c480e637a0753ff",
  "d8c1d183d047835e96ebdc5b3df35613",
  "ef7beeb5944445286c73294a0f3edfed",
  "a673f4f59841d7fdb1f2c9b373a7ba91",
  "4b6fa1e61c4268dcea5ea0865295088b",
  "43d183d2da9e0c673df9c85d2db11d46",
  "e9e400c8263f30d01fadb975aa8df38b",
  "7f6265b66013abe582dc5e16aabe7b15",
]);

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function normalizePrivateKey(value) {
  let key = value.trim();
  if (key.startsWith('"') && key.endsWith('"')) {
    try {
      const parsed = JSON.parse(key);
      if (typeof parsed === "string") key = parsed;
    } catch {
      // Continue with the original secret value.
    }
  }
  return key
    .replaceAll("\\r\\n", "\n")
    .replaceAll("\\n", "\n")
    .replace(/^\\uFEFF/, "")
    .replace(/^\uFEFF/, "");
}

function fingerprintFromKey(privateKey) {
  const publicDer = createPublicKey(createPrivateKey(privateKey)).export({
    type: "spki",
    format: "der",
  });
  return createHash("md5")
    .update(publicDer)
    .digest("hex")
    .match(/.{1,2}/g)
    .join(":");
}

function hashCandidateKey(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function loadManifest(raw) {
  const byteLength = Buffer.byteLength(raw, "utf8");
  if (byteLength > MAX_MANIFEST_BYTES) {
    throw new Error("Asset manifest exceeds the supported protected-secret size.");
  }

  const digest = hashCandidateKey(raw);
  if (digest !== EXPECTED_MANIFEST_SHA256) {
    throw new Error("Asset manifest SHA-256 does not match the reviewed Production snapshot.");
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Asset manifest is not valid JSON.");
  }

  if (!Array.isArray(parsed) || parsed.length !== EXPECTED_RECORDS) {
    throw new Error(`Expected exactly ${EXPECTED_RECORDS} asset manifest rows.`);
  }

  const seenAssetIds = new Set();
  const seenKeys = new Set();

  const records = parsed.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Asset manifest contains a malformed row.");
    }

    const assetId = String(item.assetId ?? "").trim();
    const titleId = String(item.titleId ?? "").trim();
    const legacyKey = String(item.legacyKey ?? "");
    const declaredValue = item.declaredByteSize;
    const declaredByteSize =
      declaredValue === null || declaredValue === undefined
        ? null
        : Number(declaredValue);

    if (!assetId || !ALLOWED_TITLE_IDS.has(titleId)) {
      throw new Error("Asset manifest contains an unknown asset or title identifier.");
    }
    if (!legacyKey || legacyKey !== legacyKey.trim() || legacyKey.startsWith("/") ||
        /^[a-z][a-z0-9+.-]*:\/\//i.test(legacyKey) || legacyKey.includes("\\") ||
        /[\u0000-\u001f\u007f]/.test(legacyKey)) {
      throw new Error("Asset manifest contains a blank or non-relative candidate key.");
    }
    if (declaredByteSize !== null &&
        (!Number.isSafeInteger(declaredByteSize) || declaredByteSize < 0)) {
      throw new Error("Asset manifest contains an invalid declared byte size.");
    }
    if (seenAssetIds.has(assetId) || seenKeys.has(legacyKey)) {
      throw new Error("Asset manifest contains duplicate asset IDs or candidate keys.");
    }

    seenAssetIds.add(assetId);
    seenKeys.add(legacyKey);
    return { assetId, titleId, legacyKey, declaredByteSize };
  });

  return { records, byteLength, digest };
}

const tenancy = required("OCI_TENANCY_OCID");
const user = required("OCI_USER_OCID");
const privateKey = normalizePrivateKey(required("OCI_PRIVATE_KEY"));
const fingerprint = process.env.OCI_FINGERPRINT?.trim() || fingerprintFromKey(privateKey);
const region = required("OCI_REGION");
const namespace = required("OCI_NAMESPACE");
const bucket = required("OCI_BUCKET_NAME");
const rawManifest = required("BRIDGE_PRODUCTION_ASSET_MANIFEST_JSON");

if (bucket !== EXPECTED_BUCKET) {
  throw new Error("Refusing an unexpected Production bucket.");
}
if (region !== EXPECTED_REGION) {
  throw new Error("Refusing an unexpected OCI region.");
}
if (!namespace || /[\r\n]/.test(namespace)) {
  throw new Error("OCI namespace is invalid.");
}

const manifest = loadManifest(rawManifest);
const base = `https://objectstorage.${region}.oraclecloud.com`;

function signedHeaders(url) {
  const date = new Date().toUTCString();
  const target = `head ${url.pathname}${url.search}`;
  const canonical = `(request-target): ${target}\nhost: ${url.host}\ndate: ${date}`;
  const signer = createSign("RSA-SHA256");
  signer.update(canonical);
  signer.end();

  return {
    date,
    host: url.host,
    authorization: `Signature version="1",keyId="${tenancy}/${user}/${fingerprint}",algorithm="rsa-sha256",headers="(request-target) host date",signature="${signer.sign(privateKey, "base64")}"`,
  };
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function headExactCandidate(record) {
  const objectPath =
    `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(record.legacyKey)}`;
  const url = new URL(objectPath, base);

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "HEAD",
        headers: signedHeaders(url),
        signal: AbortSignal.timeout(30000),
        redirect: "error",
      });

      if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 3) {
        await sleep(attempt * 1000);
        continue;
      }

      const contentLengthHeader = response.headers.get("content-length");
      const contentLength =
        contentLengthHeader !== null && /^\d+$/.test(contentLengthHeader)
          ? Number(contentLengthHeader)
          : null;
      const sizeComparable =
        record.declaredByteSize !== null && record.declaredByteSize > 0 && contentLength !== null;

      return {
        assetId: record.assetId,
        titleId: record.titleId,
        candidateKeySha256: hashCandidateKey(record.legacyKey),
        httpStatus: response.status,
        objectExistsAtExactCandidateKey: response.status === 200,
        ociContentLength: contentLength,
        declaredByteSize: record.declaredByteSize,
        sizeMatches: sizeComparable ? contentLength === record.declaredByteSize : null,
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        outcome:
          response.status === 200
            ? "PRESENT_AT_EXACT_CANDIDATE_KEY"
            : response.status === 404
              ? "NOT_FOUND_AT_EXACT_CANDIDATE_KEY"
              : "UNVERIFIED_HTTP_STATUS",
      };
    } catch (error) {
      if (attempt < 3) {
        await sleep(attempt * 1000);
        continue;
      }
      return {
        assetId: record.assetId,
        titleId: record.titleId,
        candidateKeySha256: hashCandidateKey(record.legacyKey),
        httpStatus: null,
        objectExistsAtExactCandidateKey: false,
        ociContentLength: null,
        declaredByteSize: record.declaredByteSize,
        sizeMatches: null,
        etag: null,
        lastModified: null,
        outcome: "NETWORK_ERROR",
        errorClass: error instanceof Error ? error.name : "UnknownError",
      };
    }
  }

  throw new Error("Unreachable HEAD retry state.");
}

async function mapWithConcurrency(items, limit, mapper) {
  const output = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      output[index] = await mapper(items[index]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return output;
}

const results = await mapWithConcurrency(manifest.records, CONCURRENCY, headExactCandidate);
const present = results.filter((item) => item.httpStatus === 200).length;
const missing = results.filter((item) => item.httpStatus === 404).length;
const unverified = results.filter((item) => item.httpStatus !== 200 && item.httpStatus !== 404).length;
const sizeComparable = results.filter((item) => item.sizeMatches !== null);
const sizeMatches = sizeComparable.filter((item) => item.sizeMatches).length;
const sizeMismatches = sizeComparable.filter((item) => !item.sizeMatches).length;

const report = {
  reportType: "READ_ONLY_OCI_PER_ASSET_HEAD_VERIFICATION",
  generatedAt: new Date().toISOString(),
  provider: "oracle-cloud-infrastructure-object-storage",
  region,
  bucket,
  manifest: {
    source: "protected GitHub Environment secret generated from a read-only Production SQL query",
    recordCount: manifest.records.length,
    utf8Bytes: manifest.byteLength,
    sha256: manifest.digest,
    rawCandidateKeysIncluded: false,
  },
  complete: results.length === EXPECTED_RECORDS,
  summary: {
    headChecksCompleted: results.length,
    expectedHeadChecks: EXPECTED_RECORDS,
    presentAtExactCandidateKey: present,
    notFoundAtExactCandidateKey: missing,
    unverifiedOrNetworkErrors: unverified,
    positiveDeclaredSizeComparisons: sizeComparable.length,
    matchingSizes: sizeMatches,
    mismatchingSizes: sizeMismatches,
    zeroOrNullDeclaredSizeNotCompared: results.length - sizeComparable.length,
  },
  perAsset: results,
  interpretation: {
    objectPresence:
      "HTTP 200 confirms an object exists at the exact legacy candidate key in this OCI bucket; HTTP 404 means it does not exist at that exact key.",
    provenance:
      "A HEAD match alone does not establish historical ownership, asset-content identity, or verified OCI provenance. Do not backfill bridge_assets storage fields from this report alone.",
    etag:
      "ETag is reported as provider metadata and is not treated as a SHA-256 checksum.",
    size:
      "Only positive declared byte sizes are compared. Zero or null legacy sizes are reported as unknown, not as mismatches.",
  },
  safety: {
    httpMethodsUsed: ["HEAD"],
    objectGets: 0,
    objectPuts: 0,
    copies: 0,
    tierTransitions: 0,
    restores: 0,
    deletes: 0,
    databaseReads: 0,
    databaseWrites: 0,
    assetMetadataWrites: 0,
    titleOrRightsChanges: 0,
    rawCandidateKeysLogged: false,
    note: "No media bytes are downloaded and no database or object metadata is changed.",
  },
};

await writeFile(
  "oci-head-verification-report.json",
  JSON.stringify(report, null, 2) + String.fromCharCode(10),
  { mode: 0o600 },
);
console.log(JSON.stringify(report, null, 2));

if (!report.complete || missing > 0 || unverified > 0 || sizeMismatches > 0) {
  process.exitCode = 1;
}

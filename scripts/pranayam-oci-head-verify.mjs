import { createPrivateKey, createPublicKey, createSign, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";

const REGION = "ap-mumbai-1";
const BUCKET = "bucket-20260526-1544";
const TITLE_ID = "f15e0a5385aaf8365f6ad730de747da0";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function normalizePrivateKey(value) {
  return value.trim()
    .replaceAll("\\r\\n", "\n")
    .replaceAll("\\n", "\n")
    .replace(/^\\uFEFF/, "")
    .replace(/^\uFEFF/, "");
}

const tenancy = required("OCI_TENANCY_OCID");
const user = required("OCI_USER_OCID");
const privateKey = normalizePrivateKey(required("OCI_PRIVATE_KEY"));
const fingerprint = required("OCI_FINGERPRINT");
const namespace = required("OCI_NAMESPACE");
const candidates = JSON.parse(required("OCI_CANDIDATE_MANIFEST_JSON"));

if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > 12) {
  throw new Error("Candidate manifest must contain between 1 and 12 entries.");
}
for (const item of candidates) {
  if (!item || typeof item.assetId !== "string" || typeof item.kind !== "string" ||
      typeof item.objectKey !== "string" || !item.objectKey.startsWith("bridge/") ||
      !item.objectKey.includes(`/${TITLE_ID}/`)) {
    throw new Error("Every candidate must identify a Pranayam asset and a bridge/ object key.");
  }
  if (item.expectedBytes !== null && item.expectedBytes !== undefined &&
      (!Number.isSafeInteger(item.expectedBytes) || item.expectedBytes < 0)) {
    throw new Error("expectedBytes must be a non-negative integer or null.");
  }
  if (item.expectedSha256 && !/^[a-f0-9]{64}$/i.test(item.expectedSha256)) {
    throw new Error("expectedSha256 must be a 64-character hexadecimal SHA-256.");
  }
}

function signHeaders(url) {
  const date = new Date().toUTCString();
  const requestTarget = `head ${url.pathname}`;
  const canonical = `(request-target): ${requestTarget}\nhost: ${url.host}\ndate: ${date}`;
  const signer = createSign("RSA-SHA256");
  signer.update(canonical);
  signer.end();
  const signature = signer.sign(privateKey, "base64");
  return {
    date,
    host: url.host,
    authorization: `Signature version="1",keyId="${tenancy}/${user}/${fingerprint}",algorithm="rsa-sha256",headers="(request-target) host date",signature="${signature}"`,
  };
}

async function inspectObject(item) {
  const encodedKey = item.objectKey.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(BUCKET)}/o/${encodedKey}`, `https://objectstorage.${REGION}.oraclecloud.com`);
  try {
    const response = await fetch(url, {
      method: "HEAD",
      headers: signHeaders(url),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      return {
        assetId: item.assetId,
        kind: item.kind,
        status: response.status === 404 ? "NOT_FOUND" : response.status === 403 ? "ACCESS_DENIED" : "OCI_ERROR",
        httpStatus: response.status,
      };
    }
    const lengthText = response.headers.get("content-length");
    const actualBytes = lengthText === null ? null : Number(lengthText);
    const metadataSha256 = response.headers.get("opc-meta-sha256") ||
      response.headers.get("x-object-meta-sha256") || null;
    const sizeMatches = item.expectedBytes == null
      ? null
      : actualBytes === item.expectedBytes;
    const checksumMatches = item.expectedSha256
      ? metadataSha256?.toLowerCase() === item.expectedSha256.toLowerCase()
      : null;
    return {
      assetId: item.assetId,
      kind: item.kind,
      status: sizeMatches === false || checksumMatches === false ? "MISMATCH" : "OBJECT_READABLE",
      httpStatus: response.status,
      expectedBytes: item.expectedBytes ?? null,
      actualBytes,
      sizeMatches,
      expectedSha256: item.expectedSha256 ?? null,
      metadataSha256,
      checksumMatches,
      etagPresent: Boolean(response.headers.get("etag")),
      note: metadataSha256 ? "SHA-256 metadata available; verify it against trusted source checksum." : "No SHA-256 metadata exposed by OCI HEAD; ETag is not treated as SHA-256.",
    };
  } catch (error) {
    return {
      assetId: item.assetId,
      kind: item.kind,
      status: "REQUEST_FAILED",
      error: error instanceof Error ? error.message : "Unknown request failure",
    };
  }
}

const results = [];
for (const item of candidates) results.push(await inspectObject(item));

const report = {
  reportType: "PRANAYAM_PRODUCTION_OCI_HEAD_VERIFICATION",
  generatedAt: new Date().toISOString(),
  titleId: TITLE_ID,
  region: REGION,
  bucket: BUCKET,
  operations: ["HEAD object"],
  productionWrites: 0,
  mediaDownloads: 0,
  copies: 0,
  results,
  summary: {
    candidates: results.length,
    readable: results.filter(x => x.status === "OBJECT_READABLE").length,
    mismatches: results.filter(x => x.status === "MISMATCH").length,
    notFound: results.filter(x => x.status === "NOT_FOUND").length,
    accessDenied: results.filter(x => x.status === "ACCESS_DENIED").length,
    failed: results.filter(x => x.status === "REQUEST_FAILED" || x.status === "OCI_ERROR").length,
  },
};
await writeFile("pranayam-oci-head-report.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));

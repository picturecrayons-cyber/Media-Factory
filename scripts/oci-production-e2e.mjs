import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  deleteObject,
  sealVerifiedObject,
  signDownload,
  signUpload,
  verifyObject,
} from "../src/lib/bridge/oci-object-storage.server.ts";

const e2eBucket = process.env.OCI_BUCKET_NAME?.trim();
const productionBucket = process.env.OCI_PRODUCTION_BUCKET_NAME?.trim();
if (!e2eBucket || !productionBucket) {
  throw new Error("OCI E2E requires separately configured OCI_BUCKET_NAME (non-production) and OCI_PRODUCTION_BUCKET_NAME values");
}
if (e2eBucket === productionBucket) {
  throw new Error("Refusing OCI E2E: configured bucket matches the Production bucket");
}
if (!/(?:^|[-_])(?:e2e|test|staging)(?:$|[-_])/i.test(e2eBucket)) {
  throw new Error("Refusing OCI E2E: bucket name must explicitly identify an e2e, test or staging bucket");
}

const runId = randomUUID();
const payload = Buffer.from(`CRAYONS-BRIDGE-OCI-E2E:${runId}`, "utf8");
const key = `bridge/_e2e/${Date.now()}-${runId}.txt`;
const sealedKey = `${key}.verified/${runId}`;

let sourceUploaded = false;
let sealedCreated = false;

try {
  const upload = await signUpload({ key, contentType: "text/plain", bucket: e2eBucket });
  assert.equal(upload.method, "PUT");
  const put = await fetch(upload.url, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: payload,
  });
  assert.ok(put.ok, `OCI upload failed: ${put.status}`);
  sourceUploaded = true;

  const verified = await verifyObject(key, "text/plain", e2eBucket);
  assert.equal(verified.byteSize, payload.byteLength);
  assert.ok(verified.etag, "OCI source ETag missing");

  sealedCreated = true;
  const sealed = await sealVerifiedObject(key, sealedKey, verified.etag, undefined, e2eBucket);
  assert.equal(sealed.byteSize, payload.byteLength);
  assert.ok(sealed.etag, "OCI sealed ETag missing");

  const download = await signDownload({ key: sealedKey, bucket: e2eBucket });
  assert.equal(download.method, "GET");
  const get = await fetch(download.url);
  assert.ok(get.ok, `OCI download failed: ${get.status}`);
  const downloaded = Buffer.from(await get.arrayBuffer());
  assert.deepEqual(downloaded, payload, "OCI round-trip payload mismatch");

  console.log(JSON.stringify({
    status: "PASS",
    provider: "oracle-oci-object-storage",
    region: process.env.OCI_REGION,
    bucket: e2eBucket,
    productionBucketDistinct: e2eBucket !== productionBucket,
    sourceKey: key,
    sealedKey,
    byteSize: payload.byteLength,
    checks: ["signed-upload", "object-verification", "immutable-seal", "signed-download", "payload-integrity"],
  }, null, 2));
} finally {
  if (sealedCreated) await deleteObject(sealedKey, e2eBucket).catch(() => undefined);
  if (sourceUploaded) await deleteObject(key, e2eBucket).catch(() => undefined);
}

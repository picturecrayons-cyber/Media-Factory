import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  signUpload,
  verifyObject,
  verifyObjectSha256,
} from "./oci-object-storage.server.ts";
import { getDitPrimaryStorageReadiness } from "./dit-storage-policy.ts";
import {
  evaluateOwnerAdminSubmissionReadiness,
  canResubmitOwnerAdminSubmission,
} from "./owner-admin-submission-policy.ts";

test("Testing mock-storage flow uploads through a short-lived write PAR and verifies bytes", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "test-bucket",
    VERCEL_ENV: "preview",
    DATABASE_TARGET: "staging",
    OCI_PRIMARY_PREFIX: "bridge-testing/",
    OCI_TESTING_SCOPE_CONFIRMED: "true",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const objects = new Map<string, { bytes: Buffer; contentType: string }>();
  const key = "bridge-testing/mock-e2e/title-master.mp4";
  const bytes = Buffer.from("mock-title-master-bytes");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  Object.assign(process.env, values);

  try {
    const readiness = getDitPrimaryStorageReadiness({
      tenancy: values.OCI_TENANCY_OCID,
      user: values.OCI_USER_OCID,
      privateKey: values.OCI_PRIVATE_KEY,
      region: values.OCI_REGION,
      bucket: values.OCI_BUCKET_NAME,
      primaryPrefix: values.OCI_PRIMARY_PREFIX,
      testingScopeConfirmed: true,
      vercelEnv: "preview",
      databaseTarget: "staging",
    });
    assert.equal(readiness.ready, true);

    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || "GET";

      if (method === "POST" && url.pathname === "/n/test-namespace/b/test-bucket/p/") {
        return Response.json({ accessUri: "/p/mock-write-par" });
      }
      if (method === "PUT" && url.pathname === "/p/mock-write-par") {
        assert.equal(url.origin, "https://objectstorage.ap-mumbai-1.oraclecloud.com");
        const body = Buffer.from(init?.body as ArrayBuffer);
        objects.set(key, { bytes: body, contentType: String(new Headers(init?.headers).get("content-type")) });
        return new Response(null, { status: 200 });
      }
      const objectPath = "/n/test-namespace/b/test-bucket/o/" + encodeURIComponent(key);
      if (method === "HEAD" && url.pathname === objectPath) {
        const object = objects.get(key);
        if (!object) return new Response(null, { status: 404 });
        return new Response(null, {
          status: 200,
          headers: {
            "content-length": String(object.bytes.byteLength),
            "content-type": object.contentType,
            etag: '"mock-etag"',
          },
        });
      }
      if (method === "GET" && url.pathname === objectPath) {
        const object = objects.get(key);
        if (!object) return new Response(null, { status: 404 });
        return new Response(object.bytes, {
          status: 200,
          headers: {
            "content-length": String(object.bytes.byteLength),
            "content-type": object.contentType,
            etag: '"mock-etag"',
          },
        });
      }
      throw new Error(`Unexpected mock OCI request: ${method} ${url.pathname}`);
    };

    const signed = await signUpload({
      key,
      contentType: "video/mp4",
      expiresIn: 300,
    });
    assert.equal(signed.method, "PUT");
    assert.match(signed.url, /\/p\/mock-write-par$/);
    assert.equal(new URL(signed.url).origin, "https://objectstorage.ap-mumbai-1.oraclecloud.com");

    const upload = await globalThis.fetch(signed.url, {
      method: "PUT",
      headers: { "content-type": "video/mp4" },
      body: bytes,
    });
    assert.equal(upload.ok, true);

    const verified = await verifyObject(key, "video/mp4");
    assert.equal(verified.byteSize, bytes.byteLength);
    const checksum = await verifyObjectSha256(key, sha256, bytes.byteLength);
    assert.equal(checksum.verified, true);
    assert.equal(checksum.sha256, sha256);

    const ownerReadiness = evaluateOwnerAdminSubmissionReadiness({
      titleStatus: "PREPARING",
      masterKey: key,
      posterKey: "bridge-testing/mock-e2e/poster.jpg",
      masterAssetVerified: true,
      artworkAssetVerified: true,
      activeStudioMembership: true,
    });
    assert.equal(ownerReadiness.eligible, true);
    assert.equal(canResubmitOwnerAdminSubmission("SUBMITTED"), false);
    assert.equal(canResubmitOwnerAdminSubmission("NEEDS_CORRECTION"), true);
    assert.equal(canResubmitOwnerAdminSubmission("ACCEPTED_INTAKE"), false);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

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

test("Testing mock-storage flow uploads master and poster through short-lived write PARs and verifies bytes", async () => {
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
  let activeObjectKey = "";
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
        const parRequest = JSON.parse(String(init?.body));
        assert.equal(parRequest.accessType, "ObjectWrite");
        assert.ok(parRequest.objectName.startsWith("bridge-testing/"));
        const expiry = Date.parse(parRequest.timeExpires);
        assert.ok(expiry > Date.now());
        assert.ok(expiry <= Date.now() + 301_000);
        activeObjectKey = parRequest.objectName;
        return Response.json({ accessUri: "/p/mock-write-par" });
      }
      if (method === "PUT" && url.pathname === "/p/mock-write-par") {
        assert.equal(url.origin, "https://objectstorage.ap-mumbai-1.oraclecloud.com");
        assert.ok(activeObjectKey.startsWith("bridge-testing/"));
        const body = Buffer.from(init?.body as ArrayBuffer);
        objects.set(activeObjectKey, {
          bytes: body,
          contentType: String(new Headers(init?.headers).get("content-type")),
        });
        return new Response(null, { status: 200 });
      }
      const objectPrefix = "/n/test-namespace/b/test-bucket/o/";
      if ((method === "HEAD" || method === "GET") && url.pathname.startsWith(objectPrefix)) {
        const objectKey = decodeURIComponent(url.pathname.slice(objectPrefix.length));
        const object = objects.get(objectKey);
        if (!object) return new Response(null, { status: 404 });
        const headers = {
          "content-length": String(object.bytes.byteLength),
          "content-type": object.contentType,
          etag: '"mock-etag"',
        };
        return method === "HEAD"
          ? new Response(null, { status: 200, headers })
          : new Response(new Uint8Array(object.bytes), { status: 200, headers });
      }
      throw new Error(`Unexpected mock OCI request: ${method} ${url.pathname}`);
    };

    async function uploadAndVerify(key: string, contentType: string, bytes: Buffer) {
      const signed = await signUpload({ key, contentType, expiresIn: 300 });
      assert.equal(signed.method, "PUT");
      assert.equal(signed.key, key);
      assert.equal(new URL(signed.url).origin, "https://objectstorage.ap-mumbai-1.oraclecloud.com");
      const upload = await globalThis.fetch(signed.url, {
        method: "PUT",
        headers: { "content-type": contentType },
        body: new Uint8Array(bytes),
      });
      assert.equal(upload.ok, true);
      const metadata = await verifyObject(key, contentType);
      assert.equal(metadata.byteSize, bytes.byteLength);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const checksum = await verifyObjectSha256(key, sha256, bytes.byteLength);
      assert.equal(checksum.verified, true);
      assert.equal(checksum.sha256, sha256);
      return true;
    }

    const masterKey = "bridge-testing/mock-e2e/title-master.mp4";
    const posterKey = "bridge-testing/mock-e2e/title-poster.jpg";
    const masterVerified = await uploadAndVerify(masterKey, "video/mp4", Buffer.from("mock-title-master-bytes"));
    const artworkVerified = await uploadAndVerify(posterKey, "image/jpeg", Buffer.from("mock-title-poster-bytes"));

    const ownerReadiness = evaluateOwnerAdminSubmissionReadiness({
      titleStatus: "PREPARING",
      masterKey,
      posterKey,
      masterAssetVerified: masterVerified,
      artworkAssetVerified: artworkVerified,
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

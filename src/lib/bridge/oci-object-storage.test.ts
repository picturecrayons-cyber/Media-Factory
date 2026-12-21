import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { sealVerifiedObject, verifyObject } from "./oci-object-storage.server.ts";

test("OCI private key normalization accepts escaped and quoted PEM secrets", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const variants = [
    pem,
    JSON.stringify(pem),
    pem.replaceAll("\n", "\\n"),
    JSON.stringify(pem.replaceAll("\n", "\\n")),
  ];

  const originalFetch = globalThis.fetch;
  const keys = [
    "OCI_TENANCY_OCID",
    "OCI_USER_OCID",
    "OCI_PRIVATE_KEY",
    "OCI_FINGERPRINT",
    "OCI_REGION",
    "OCI_NAMESPACE",
    "OCI_BUCKET_NAME",
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  try {
    for (const variant of variants) {
      Object.assign(process.env, {
        OCI_TENANCY_OCID: "test-tenancy",
        OCI_USER_OCID: "test-user",
        OCI_PRIVATE_KEY: variant,
        OCI_FINGERPRINT: "test-fingerprint",
        OCI_REGION: "ap-mumbai-1",
        OCI_NAMESPACE: "test-namespace",
        OCI_BUCKET_NAME: "test-bucket",
      });
      globalThis.fetch = async () =>
        new Response(null, {
          status: 200,
          headers: { "content-length": "1", etag: '"test-etag"' },
        });

      await assert.doesNotReject(verifyObject("asset-key"));
    }
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OCI copy polling uses Object Storage and only verifies successful copies", async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "test-bucket",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  try {
    for (const outcome of ["SUCCEEDED", "COMPLETED", "FAILED", "CANCELED", "HTTP_ERROR"]) {
      await t.test(outcome, async () => {
        const calls: Array<{ url: URL; method: string }> = [];
        globalThis.fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = init?.method || "GET";
          calls.push({ url, method });
          assert.equal(url.origin, "https://objectstorage.ap-mumbai-1.oraclecloud.com");
          if (method === "POST") {
            assert.equal(url.pathname, "/n/test-namespace/b/test-bucket/actions/copyObject");
            assert.equal(JSON.parse(String(init?.body)).sourceObjectIfMatch, "source-etag");
            return new Response(null, { status: 202, headers: { "opc-work-request-id": "copy/id" } });
          }
          if (method === "GET") {
            assert.equal(url.pathname, "/workRequests/copy%2Fid");
            const headers = new Headers(init?.headers);
            const signature = headers.get("authorization")?.match(/signature="([^"]+)"/)?.[1];
            assert.ok(signature);
            const signed = `(request-target): get ${url.pathname}\nhost: ${url.host}\ndate: ${headers.get("date")}`;
            assert.ok(verify("RSA-SHA256", Buffer.from(signed), publicKey, Buffer.from(signature, "base64")));
            return outcome === "HTTP_ERROR"
              ? new Response(null, { status: 403 })
              : Response.json({ status: outcome });
          }
          assert.equal(method, "HEAD");
          assert.equal(url.pathname, "/n/test-namespace/b/test-bucket/o/sealed-key");
          return new Response(null, { headers: { "content-length": "12", etag: '"sealed-etag"' } });
        };
        if (outcome === "SUCCEEDED" || outcome === "COMPLETED") {
          assert.equal((await sealVerifiedObject("source-key", "sealed-key", "source-etag")).byteSize, 12);
          assert.deepEqual(calls.map((call) => call.method), ["POST", "GET", "HEAD"]);
        } else {
          const message = outcome === "HTTP_ERROR" ? /lookup failed \(403\)/ : new RegExp(`copy ${outcome.toLowerCase()}`);
          await assert.rejects(sealVerifiedObject("source-key", "sealed-key", "source-etag"), message);
          assert.deepEqual(calls.map((call) => call.method), ["POST", "GET"]);
        }
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});


test("OCI object verification rejects an unexpected content type", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy", OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint", OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace", OCI_BUCKET_NAME: "test-bucket",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  globalThis.fetch = async () => new Response(null, { status: 200,
    headers: { "content-length": "12", "content-type": "image/png", etag: '"test-etag"' } });
  try {
    await assert.rejects(verifyObject("asset-key", "video/mp4"), /content type mismatch/);
    assert.equal((await verifyObject("asset-key", "image/png")).contentType, "image/png");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("OCI copy work-request handles transient 404 propagation delay and recovers", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "test-bucket",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);

  try {
    let getAttempts = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || "GET";
      if (method === "POST") {
        return new Response(null, { status: 202, headers: { "opc-work-request-id": "wr-transient-1" } });
      }
      if (method === "GET") {
        getAttempts += 1;
        // First attempt returns 404 (temporary not-yet-visible during propagation window)
        if (getAttempts === 1) {
          return new Response(null, { status: 404 });
        }
        // Second attempt returns SUCCEEDED
        return Response.json({ status: "SUCCEEDED" });
      }
      // HEAD on destination object
      return new Response(null, { headers: { "content-length": "42", etag: '"sealed-etag"' } });
    };

    const sealed = await sealVerifiedObject("src", "dst", "etag", {
      propagationGracePeriodMs: 5_000,
      pollIntervalMs: 5,
    });
    assert.equal(sealed.byteSize, 42);
    assert.equal(getAttempts, 2);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OCI copy work-request fails closed on persistent 404 after propagation grace period", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "test-bucket",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);

  try {
    globalThis.fetch = async (input, init) => {
      const method = init?.method || "GET";
      if (method === "POST") {
        return new Response(null, { status: 202, headers: { "opc-work-request-id": "wr-persistent-404" } });
      }
      if (method === "GET") {
        return new Response(null, { status: 404 });
      }
      return new Response(null, { headers: { "content-length": "42", etag: '"sealed-etag"' } });
    };

    await assert.rejects(
      sealVerifiedObject("src", "dst", "etag", {
        propagationGracePeriodMs: 20,
        pollIntervalMs: 5,
      }),
      /lookup failed \(404\)/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OCI copy fails when destination object is missing after copy completion", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "test-bucket",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);

  try {
    globalThis.fetch = async (input, init) => {
      const method = init?.method || "GET";
      if (method === "POST") {
        return new Response(null, { status: 202, headers: { "opc-work-request-id": "wr-ok" } });
      }
      if (method === "GET") {
        return Response.json({ status: "SUCCEEDED" });
      }
      // Destination HEAD returns 404
      return new Response(null, { status: 404 });
    };

    await assert.rejects(
      sealVerifiedObject("src", "dst", "etag", {
        propagationGracePeriodMs: 50,
        pollIntervalMs: 5,
      }),
      /verification failed \(404\)/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OCI copy fails closed when copyObject returns precondition error 412", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "test-bucket",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);

  try {
    globalThis.fetch = async (input, init) => {
      const method = init?.method || "GET";
      if (method === "POST") {
        return new Response(null, { status: 412 });
      }
      return new Response(null, { status: 500 });
    };

    await assert.rejects(
      sealVerifiedObject("src", "dst", "mismatched-etag"),
      /copy failed \(412\)/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});



test("OCI Recovery copy uses a distinct destination bucket and verifies the Recovery object", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "primary-vault",
    OCI_RECOVERY_BUCKET_NAME: "recovery-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  try {
    const calls: Array<{ url: URL; method: string; body?: string }> = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || "GET";
      calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "POST") {
        assert.equal(url.pathname, "/n/test-namespace/b/primary-vault/actions/copyObject");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.destinationBucket, "recovery-vault");
        assert.equal(body.sourceObjectIfMatch, "source-etag");
        return new Response(null, { status: 202, headers: { "opc-work-request-id": "recovery-copy/1" } });
      }
      if (method === "GET") {
        assert.equal(url.pathname, "/workRequests/recovery-copy%2F1");
        return Response.json({ status: "COMPLETED" });
      }
      assert.equal(method, "HEAD");
      assert.equal(url.pathname, "/n/test-namespace/b/recovery-vault/o/recovery-key");
      return new Response(null, { status: 200, headers: { "content-length": "12", etag: '"recovery-etag"' } });
    };
    const result = await sealVerifiedObject("source-key", "recovery-key", "source-etag", undefined, "recovery-vault");
    assert.equal(result.byteSize, 12);
    assert.equal(result.etag, "recovery-etag");
    assert.deepEqual(calls.map((call) => call.method), ["POST", "GET", "HEAD"]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OCI SHA-256 read-back streams object bytes from the specified bucket", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "primary-vault",
    OCI_RECOVERY_BUCKET_NAME: "recovery-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(init?.method, "GET");
      assert.equal(url.pathname, "/n/test-namespace/b/recovery-vault/o/verified-key");
      return new Response("hello world!", { status: 200, headers: { "content-length": "12" } });
    };
    const { createHash } = await import("node:crypto");
    const sha256 = createHash("sha256").update("hello world!").digest("hex");
    const result = await (await import("./oci-object-storage.server.ts")).verifyObjectSha256(
      "verified-key", sha256, 12, "recovery-vault",
    );
    assert.equal(result.bucket, "recovery-vault");
    assert.equal(result.byteSize, 12);
    assert.equal(result.sha256, sha256);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("OCI SHA-256 read-back rejects a byte-for-byte mismatch", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const values = {
    OCI_TENANCY_OCID: "test-tenancy",
    OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: "test-fingerprint",
    OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace",
    OCI_BUCKET_NAME: "primary-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  try {
    globalThis.fetch = async () => new Response("different", { status: 200, headers: { "content-length": "9" } });
    const { createHash } = await import("node:crypto");
    const sha256 = createHash("sha256").update("expected").digest("hex");
    const { verifyObjectSha256 } = await import("./oci-object-storage.server.ts");
    await assert.rejects(verifyObjectSha256("object-key", sha256, 9), /SHA-256 mismatch/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});


test("OCI diagnostic deletes only the exact version IDs created in each versioned bucket", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { createHash } = await import("node:crypto");
  const publicDer = publicKey.export({ type: "spki", format: "der" });
  const fingerprint = createHash("md5").update(publicDer).digest("hex").match(/.{1,2}/g)!.join(":");
  const values = {
    OCI_TENANCY_OCID: "test-tenancy", OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: fingerprint, OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace", OCI_BUCKET_NAME: "primary-vault",
    OCI_RECOVERY_BUCKET_NAME: "recovery-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  const deleted: Array<{ bucket: string; versionId: string }> = [];
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || "GET";
      if (url.pathname === "/n/test-namespace/") return new Response('"test-namespace"', { status: 200 });
      if (url.pathname.endsWith("/b/primary-vault/") || url.pathname.endsWith("/b/recovery-vault/")) return new Response(null, { status: 200 });
      if (method === "PUT") return new Response(null, { status: 200, headers: { etag: '"p-etag"', "opc-version-id": "primary-version-new" } });
      if (method === "POST") return new Response(null, { status: 202, headers: { "opc-work-request-id": "copy-123" } });
      if (url.pathname === "/workRequests/copy-123") return Response.json({ status: "COMPLETED" });
      if (method === "DELETE") {
        const versionId = url.searchParams.get("versionId");
        assert.ok(versionId === "primary-version-new" || versionId === "recovery-version-new");
        deleted.push({ bucket: url.pathname.includes("/b/primary-vault/") ? "primary-vault" : "recovery-vault", versionId });
        return new Response(null, { status: 204 });
      }
      if (method === "HEAD" && url.searchParams.has("versionId")) return new Response(null, { status: 404 });
      if (method === "HEAD") {
        const recovery = url.pathname.includes("/b/recovery-vault/");
        return new Response(null, { status: 200, headers: {
          "content-length": String(Buffer.byteLength(String(init?.body ?? ""))),
          etag: recovery ? '"r-etag"' : '"p-etag"',
          "opc-version-id": recovery ? "recovery-version-new" : "primary-version-new",
        } });
      }
      if (method === "GET" && url.pathname.includes("/o/")) {
        const match = url.pathname.match(/oci-smoke-([0-9a-f-]+)\.txt$/);
        assert.ok(match, "diagnostic object key should contain the generated nonce");
        const sourcePayload = `StreamVista OCI storage verification\\nNonce: ${match[1]}\\n`;
        return new Response(sourcePayload, { status: 200, headers: { "content-length": String(Buffer.byteLength(sourcePayload)) } });
      }
      return new Response(null, { status: 200 });
    };
    const { runOciStorageSmokeTest } = await import("./oci-object-storage.server.ts");
    const result = await runOciStorageSmokeTest();
    assert.equal(result.passed, true);
    assert.deepEqual(deleted, [
      { bucket: "recovery-vault", versionId: "recovery-version-new" },
      { bucket: "primary-vault", versionId: "primary-version-new" },
    ]);
    assert.ok(!deleted.some((entry) => entry.versionId === "pre-existing-primary-version"));
    assert.ok(!deleted.some((entry) => entry.versionId === "pre-existing-recovery-version"));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("OCI diagnostic fails closed when a version ID is unavailable", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { createHash } = await import("node:crypto");
  const fingerprint = createHash("md5").update(publicKey.export({ type: "spki", format: "der" })).digest("hex").match(/.{1,2}/g)!.join(":");
  const values = {
    OCI_TENANCY_OCID: "test-tenancy", OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: fingerprint, OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace", OCI_BUCKET_NAME: "primary-vault",
    OCI_RECOVERY_BUCKET_NAME: "recovery-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/b/primary-vault/") || url.pathname.endsWith("/b/recovery-vault/")) return new Response(null, { status: 200 });
      if (init?.method === "PUT") return new Response(null, { status: 200, headers: { etag: '"p-etag"' } });
      return new Response(null, { status: 404 });
    };
    const { runOciStorageSmokeTest } = await import("./oci-object-storage.server.ts");
    const result = await runOciStorageSmokeTest();
    assert.equal(result.passed, false);
    assert.equal(result.cleanup.primary.absentAfterCleanup, false);
    assert.match(result.cleanup.primary.error ?? "", /version ID was not captured/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});


test("OCI diagnostic resolves a delayed Recovery copy before deleting its exact version", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { createHash } = await import("node:crypto");
  const fingerprint = createHash("md5").update(publicKey.export({ type: "spki", format: "der" })).digest("hex").match(/.{1,2}/g)!.join(":");
  const values = {
    OCI_TENANCY_OCID: "test-tenancy", OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: fingerprint, OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace", OCI_BUCKET_NAME: "primary-vault",
    OCI_RECOVERY_BUCKET_NAME: "recovery-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  let copyPolls = 0;
  const deleted: string[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || "GET";
      if (url.pathname.endsWith("/b/primary-vault/") || url.pathname.endsWith("/b/recovery-vault/")) return new Response(null, { status: 200 });
      if (method === "PUT") return new Response(null, { status: 200, headers: { etag: '"p-etag"', "opc-version-id": "primary-version-created" } });
      if (method === "POST") return new Response(null, { status: 202, headers: { "opc-work-request-id": "late-copy-1" } });
      if (url.pathname === "/workRequests/late-copy-1") {
        copyPolls += 1;
        // The first bounded polling window expires while OCI reports the copy pending.
        // The cleanup window then sees completion and must identify the destination version.
        return Response.json({ status: copyPolls <= 2 ? "IN_PROGRESS" : "COMPLETED" });
      }
      if (method === "GET" && url.pathname.includes("/o/")) {
        const nonce = url.pathname.match(/oci-smoke-([0-9a-f-]+)\.txt$/)?.[1];
        const payload = `StreamVista OCI storage verification\\nNonce: ${nonce}\\n`;
        return new Response(payload, { status: 200, headers: { "content-length": String(Buffer.byteLength(payload)) } });
      }
      if (method === "HEAD" && url.searchParams.has("versionId")) return new Response(null, { status: 404 });
      if (method === "HEAD") return new Response(null, { status: 200, headers: {
        "content-length": "64", etag: '"r-etag"', "opc-version-id": "recovery-version-created",
      }});
      if (method === "DELETE") {
        const id = url.searchParams.get("versionId");
        assert.ok(id === "primary-version-created" || id === "recovery-version-created");
        deleted.push(id);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 200 });
    };
    const { runOciStorageSmokeTest } = await import("./oci-object-storage.server.ts");
    const result = await runOciStorageSmokeTest({ copyTimeoutMs: 10, cleanupTimeoutMs: 100, pollIntervalMs: 5 });
    assert.equal(result.passed, false, "the original copy timed out, so the diagnostic must not pass");
    assert.equal(result.cleanup.recovery.absentAfterCleanup, true);
    assert.equal(result.cleanup.primary.absentAfterCleanup, true);
    assert.ok(copyPolls >= 3, "cleanup must continue polling the outstanding work request");
    assert.deepEqual(deleted.sort(), ["primary-version-created", "recovery-version-created"]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});


test("OCI diagnostic fails closed when Recovery copy stays pending beyond both bounded windows", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { createHash } = await import("node:crypto");
  const fingerprint = createHash("md5").update(publicKey.export({ type: "spki", format: "der" })).digest("hex").match(/.{1,2}/g)!.join(":");
  const values = {
    OCI_TENANCY_OCID: "test-tenancy", OCI_USER_OCID: "test-user",
    OCI_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    OCI_FINGERPRINT: fingerprint, OCI_REGION: "ap-mumbai-1",
    OCI_NAMESPACE: "test-namespace", OCI_BUCKET_NAME: "primary-vault",
    OCI_RECOVERY_BUCKET_NAME: "recovery-vault",
  };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, values);
  const deleted: string[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || "GET";
      if (url.pathname.endsWith("/b/primary-vault/") || url.pathname.endsWith("/b/recovery-vault/")) return new Response(null, { status: 200 });
      if (method === "PUT") return new Response(null, { status: 200, headers: { etag: '"p-etag"', "opc-version-id": "primary-version-safe" } });
      if (method === "POST") return new Response(null, { status: 202, headers: { "opc-work-request-id": "never-finishes" } });
      if (url.pathname === "/workRequests/never-finishes") return Response.json({ status: "IN_PROGRESS" });
      if (method === "GET" && url.pathname.includes("/o/")) {
        const nonce = url.pathname.match(/oci-smoke-([0-9a-f-]+)\.txt$/)?.[1];
        const payload = `StreamVista OCI storage verification\\nNonce: ${nonce}\\n`;
        return new Response(payload, { status: 200, headers: { "content-length": String(Buffer.byteLength(payload)) } });
      }
      if (method === "HEAD" && url.searchParams.has("versionId")) return new Response(null, { status: 404 });
      if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": "64", etag: '"p-etag"', "opc-version-id": "recovery-version-unknown" } });
      if (method === "DELETE") {
        const id = url.searchParams.get("versionId");
        assert.equal(id, "primary-version-safe", "only the known Primary version can be deleted");
        deleted.push(id);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 200 });
    };
    const { runOciStorageSmokeTest } = await import("./oci-object-storage.server.ts");
    const result = await runOciStorageSmokeTest({ copyTimeoutMs: 10, cleanupTimeoutMs: 20, pollIntervalMs: 5 });
    assert.equal(result.passed, false);
    assert.equal(result.cleanup.verified, false);
    assert.equal(result.cleanup.recovery.absentAfterCleanup, false);
    assert.match(result.cleanup.recoveryResolutionError ?? "", /still in progress/);
    assert.deepEqual(deleted, ["primary-version-safe"]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

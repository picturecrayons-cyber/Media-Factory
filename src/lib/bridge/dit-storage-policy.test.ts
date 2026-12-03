import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getDitPrimaryStorageReadiness } from "./dit-storage-policy.ts";

const complete = {
  tenancy: "ocid1.tenancy.example",
  user: "ocid1.user.example",
  privateKey: "PEM-private-key-present",
  region: "ap-mumbai-1",
  bucket: "crayons-bridge-testing",
};

describe("DIT Primary OCI readiness", () => {
  it("fails closed when OCI credentials are missing", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      privateKey: undefined,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: true,
    });
    assert.equal(result.ready, false);
  });

  it("requires the Preview runtime to be bound to the Testing database", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "production",
      testingScopeConfirmed: true,
    });
    assert.equal(result.ready, false);
    assert.match(result.message, /Testing database/);
  });

  it("requires the exact bridge-testing/ prefix in Preview", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-dit/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: true,
    });
    assert.equal(result.ready, false);
    assert.match(result.message, /bridge-testing\//);
  });

  it("requires explicit confirmation that the OCI identity is prefix restricted", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: false,
    });
    assert.equal(result.ready, false);
    assert.match(result.message, /restricted/);
  });

  it("allows only a confirmed Testing-scoped Preview Primary upload", () => {
    assert.deepEqual(getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: true,
    }), {
      ready: true,
      message: "Testing-only OCI Primary is configured. This phase verifies Primary only; Recovery and sign-off remain disabled.",
    });
  });

  it("blocks the Primary-only phase in Production and local non-Preview environments", () => {
    for (const vercelEnv of ["production", "development", undefined]) {
      const result = getDitPrimaryStorageReadiness({
        ...complete,
        primaryPrefix: "bridge-testing/",
        vercelEnv,
        databaseTarget: "staging",
        testingScopeConfirmed: true,
      });
      assert.equal(result.ready, false, String(vercelEnv));
      assert.match(result.message, /Testing Preview deployments/);
    }
  });

  it("rejects unsafe prefixes", () => {
    for (const primaryPrefix of ["/bridge-testing/", "bridge-testing/../prod/", "bridge-testing"]) {
      const result = getDitPrimaryStorageReadiness({
        ...complete,
        primaryPrefix,
        vercelEnv: "preview",
        databaseTarget: "staging",
        testingScopeConfirmed: true,
      });
      assert.equal(result.ready, false, primaryPrefix);
    }
  });
});

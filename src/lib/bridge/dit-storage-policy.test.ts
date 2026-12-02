import { describe, expect, it } from "vitest";
import { getDitPrimaryStorageReadiness } from "./dit-storage-policy";

const complete = {
  tenancy: "ocid1.tenancy.example",
  user: "ocid1.user.example",
  privateKey: "PEM-private-key-present",
  region: "ap-mumbai-1",
  bucket: "crayons-bridge-testing",
};

describe("DIT Primary OCI readiness", () => {
  it("fails closed when OCI credentials are missing", () => {
    expect(getDitPrimaryStorageReadiness({
      ...complete,
      privateKey: undefined,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: true,
    }).ready).toBe(false);
  });

  it("requires the Preview runtime to be bound to the Testing database", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "production",
      testingScopeConfirmed: true,
    });
    expect(result.ready).toBe(false);
    expect(result.message).toContain("Testing database");
  });

  it("requires the exact bridge-testing/ prefix in Preview", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-dit/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: true,
    });
    expect(result.ready).toBe(false);
    expect(result.message).toContain("bridge-testing/");
  });

  it("requires explicit confirmation that the OCI identity is prefix restricted", () => {
    const result = getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: false,
    });
    expect(result.ready).toBe(false);
    expect(result.message).toContain("restricted");
  });

  it("allows only a confirmed Testing-scoped Preview Primary upload", () => {
    expect(getDitPrimaryStorageReadiness({
      ...complete,
      primaryPrefix: "bridge-testing/",
      vercelEnv: "preview",
      databaseTarget: "staging",
      testingScopeConfirmed: true,
    })).toEqual({
      ready: true,
      message: "Testing-only OCI Primary is configured. This phase verifies Primary only; Recovery and sign-off remain disabled.",
    });
  });

  it("rejects unsafe prefixes", () => {
    for (const primaryPrefix of ["/bridge-testing/", "bridge-testing/../prod/", "bridge-testing"]) {
      expect(getDitPrimaryStorageReadiness({
        ...complete,
        primaryPrefix,
        vercelEnv: "preview",
        databaseTarget: "staging",
        testingScopeConfirmed: true,
      }).ready).toBe(false);
    }
  });
});

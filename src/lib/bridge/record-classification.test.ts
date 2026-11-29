import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ownerWorkspaceCanSeeRecord } from "./record-classification.ts";

describe("owner workspace record classification", () => {
  it("allows only explicitly classified PRODUCTION records", () => {
    assert.equal(ownerWorkspaceCanSeeRecord("PRODUCTION"), true);
  });

  it("fails closed for TEST, LEGACY, UNCLASSIFIED, NULL and unknown values", () => {
    for (const value of ["TEST", "LEGACY", "UNCLASSIFIED", null, undefined, "UNKNOWN"]) {
      assert.equal(ownerWorkspaceCanSeeRecord(value), false);
    }
  });
});

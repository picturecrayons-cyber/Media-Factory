import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ownerWorkspaceCanSeeRecord } from "./record-classification.ts";

describe("owner workspace record classification", () => {
  it("hides only records explicitly classified as TEST", () => {
    assert.equal(ownerWorkspaceCanSeeRecord("TEST"), false);
  });

  it("preserves production, legacy and unclassified records", () => {
    assert.equal(ownerWorkspaceCanSeeRecord("PRODUCTION"), true);
    assert.equal(ownerWorkspaceCanSeeRecord("LEGACY"), true);
    assert.equal(ownerWorkspaceCanSeeRecord("UNCLASSIFIED"), true);
    assert.equal(ownerWorkspaceCanSeeRecord(null), true);
    assert.equal(ownerWorkspaceCanSeeRecord(undefined), true);
  });
});

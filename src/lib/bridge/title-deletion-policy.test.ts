import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertDraftArchiveAllowed } from "./title-deletion-policy.ts";

describe("draft archive policy", () => {
  it("allows an exact-name confirmed DRAFT to be archived", () => {
    assert.doesNotThrow(() => assertDraftArchiveAllowed({ status: "DRAFT", titleName: "Test Film", confirmation: "Test Film" }));
  });
  it("rejects non-draft lifecycle states", () => {
    for (const status of ["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY", "LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"]) {
      assert.throws(() => assertDraftArchiveAllowed({ status, titleName: "Test Film", confirmation: "Test Film" }));
    }
  });
  it("rejects already archived drafts and mismatched confirmations", () => {
    assert.throws(() => assertDraftArchiveAllowed({ status: "DRAFT", archivedAt: "2026-12-03T00:00:00Z", titleName: "Test Film", confirmation: "Test Film" }));
    assert.throws(() => assertDraftArchiveAllowed({ status: "DRAFT", titleName: "Test Film", confirmation: "Other Film" }));
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { assertSafeDraftArchive } from "./title-archive-policy.ts";

const safeDraft = {
  status: "DRAFT",
  archivedAt: null,
  mergedIntoTitleId: null,
  posterKey: null,
  masterKey: null,
  blockers: [
    "public.bridge_legal_cases.title_id",
    "public.bridge_rights_grants.title_id",
    "public.bridge_title_submission_intake.title_id",
  ],
  legalCaseStatuses: ["PENDING"],
  rightsGrantStatuses: ["DRAFT"],
};

test("allows reversible archival while preserving pending legal, draft rights and intake records", () => {
  assert.doesNotThrow(() => assertSafeDraftArchive(safeDraft));
});

test("blocks non-draft, already archived, merged and media-bearing titles", () => {
  for (const patch of [
    { status: "RIGHTS_REVIEW" },
    { archivedAt: "2026-12-08T00:00:00Z" },
    { mergedIntoTitleId: "canonical-title" },
    { posterKey: "poster/object-key" },
    { masterKey: "master/object-key" },
  ]) {
    assert.throws(() => assertSafeDraftArchive({ ...safeDraft, ...patch }));
  }
});

test("blocks unexpected linked dependencies and reviewed legal/non-draft rights records", () => {
  assert.throws(() => assertSafeDraftArchive({
    ...safeDraft,
    blockers: [...safeDraft.blockers, "public.bridge_qc_cases.title_id"],
  }));
  assert.throws(() => assertSafeDraftArchive({ ...safeDraft, legalCaseStatuses: ["APPROVED"] }));
  assert.throws(() => assertSafeDraftArchive({ ...safeDraft, rightsGrantStatuses: ["VALID"] }));
});

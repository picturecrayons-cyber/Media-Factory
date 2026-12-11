import assert from "node:assert/strict";
import test from "node:test";
import { assertSafeDraftArchive, assertSafeDraftRestore } from "./title-archive-policy.ts";

const safeDraft = {
  status: "DRAFT",
  archivedAt: null,
  mergedIntoTitleId: null,
  posterKey: null,
  masterKey: null,
  blockers: [],
  legalCaseStatuses: [],
  rightsGrantStatuses: [],
};

test("allows archival only when a DRAFT title has zero linked dependencies", () => {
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

test("blocks every linked legal, rights, intake and other dependency regardless of status", () => {
  for (const blocker of [
    "public.bridge_legal_cases.title_id",
    "public.bridge_rights_grants.title_id",
    "public.bridge_title_submission_intake.title_id",
    "public.bridge_qc_cases.title_id",
    "public.bridge_assets.title_id",
  ]) {
    assert.throws(() => assertSafeDraftArchive({
      ...safeDraft,
      blockers: [blocker],
    }));
  }
  assert.throws(() => assertSafeDraftArchive({
    ...safeDraft,
    legalCaseStatuses: ["PENDING"],
  }));
  assert.throws(() => assertSafeDraftArchive({
    ...safeDraft,
    legalCaseStatuses: ["APPROVED"],
  }));
  assert.throws(() => assertSafeDraftArchive({
    ...safeDraft,
    rightsGrantStatuses: ["DRAFT"],
  }));
  assert.throws(() => assertSafeDraftArchive({
    ...safeDraft,
    rightsGrantStatuses: ["VALID"],
  }));
});

test("allows restoring an archived DRAFT only while it still has zero dependencies", () => {
  assert.doesNotThrow(() => assertSafeDraftRestore({
    ...safeDraft,
    archivedAt: "2026-12-08T00:00:00Z",
  }));
  assert.throws(() => assertSafeDraftRestore({
    ...safeDraft,
    archivedAt: "2026-12-08T00:00:00Z",
    blockers: ["public.bridge_assets.title_id"],
  }));
  assert.throws(() => assertSafeDraftRestore({
    ...safeDraft,
    archivedAt: "2026-12-08T00:00:00Z",
    legalCaseStatuses: ["PENDING"],
  }));
});

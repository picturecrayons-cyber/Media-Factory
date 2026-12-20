import test from "node:test";
import assert from "node:assert/strict";
import { summarizeTitleLibrary, titleLibrarySummaryLine } from "./title-library-reconciliation.ts";

const titles = [
  { id: "1", name: "Jananam 1947 Pranayam Thudarunnu", language: "Malayalam", year: 2024, status: "LICENSING_READY", posterAssetId: "p1" },
  { id: "2", name: "Malayalakkara Residency", language: "Malayalam", year: 2014, status: "LICENSING_READY", posterAssetId: "p2" },
  { id: "3", name: "Pranayam 1947", language: "Telugu", year: 2024, status: "RIGHTS_REVIEW", posterAssetId: null },
  { id: "4", name: "Koodal", language: "Malayalam", year: null, status: "PREPARING", posterAssetId: null },
  { id: "5", name: "TEST Bridge ekdknkd", language: "Malayalam", year: null, status: "DRAFT", posterAssetId: null },
  { id: "6", name: "Koodal", language: "Malayalam", year: null, status: "DRAFT", posterAssetId: null },
  { id: "7", name: "Old archived", language: "Malayalam", year: 2020, status: "DRAFT", archivedAt: "2026-12-20T00:00:00Z", posterAssetId: null },
];

test("reconciles visible, archived, test, duplicate and missing-poster counts", () => {
  const s = summarizeTitleLibrary(titles);
  assert.equal(s.total, 6);
  assert.equal(s.archivedHidden, 1);
  assert.equal(s.licensingWorkflow, 2);
  assert.equal(s.inReview, 1);
  assert.equal(s.draftOrPreparing, 3);
  assert.equal(s.testTitles, 1);
  assert.equal(s.missingPoster, 4);
  assert.equal(s.duplicateRows, 1);
  assert.deepEqual(s.byStatus[0], { status: "DRAFT", count: 2 });
});

test("summary line never hides archived or duplicate rows", () => {
  const line = titleLibrarySummaryLine(summarizeTitleLibrary(titles));
  assert.match(line, /6 titles in library/);
  assert.match(line, /1 possible duplicate row/);
  assert.match(line, /1 archived hidden/);
});

test("empty library summarises to zero", () => {
  assert.equal(summarizeTitleLibrary([]).total, 0);
});

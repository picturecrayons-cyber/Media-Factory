import assert from "node:assert/strict";
import test from "node:test";
import { matchesTitleWorkspaceFilters } from "./title-classification.ts";

const finished = { name: "Finished Film", language: "Malayalam", year: 2026, submissionType: "finished_film", recordClassification: "CUSTOMER" };
const concept = { ...finished, name: "Story Concept", submissionType: "story_concept" };
const fixture = { ...finished, name: "QA Fixture", recordClassification: "TEST" };

test("Studio finished-film view excludes concepts and explicit TEST records", () => {
  const filters = { submissionType: "finished_film", hideTestRecords: true };
  assert.equal(matchesTitleWorkspaceFilters(finished, filters), true);
  assert.equal(matchesTitleWorkspaceFilters(concept, filters), false);
  assert.equal(matchesTitleWorkspaceFilters(fixture, filters), false);
});

test("TEST filtering is based on explicit classification, not title names", () => {
  const filters = { hideTestRecords: true };
  assert.equal(matchesTitleWorkspaceFilters({ ...finished, name: "Testament" }, filters), true);
  assert.equal(matchesTitleWorkspaceFilters({ ...finished, recordClassification: null }, filters), true);
});

test("workspace title search is case-insensitive and covers title, language and year", () => {
  assert.equal(matchesTitleWorkspaceFilters(finished, { query: "MALAYALAM" }), true);
  assert.equal(matchesTitleWorkspaceFilters(finished, { query: "2026" }), true);
  assert.equal(matchesTitleWorkspaceFilters(finished, { query: "not found" }), false);
});

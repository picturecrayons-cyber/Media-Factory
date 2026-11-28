import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isFinishedFilmCatalogueRecord } from "./catalogue-classification.ts";

describe("Finished Film catalogue classification", () => {
  it("excludes Story / Concept submissions", () => {
    assert.equal(isFinishedFilmCatalogueRecord({ submission_type: "story_concept", record_classification: "PRODUCTION" }), false);
  });
  it("excludes TEST-classified records", () => {
    assert.equal(isFinishedFilmCatalogueRecord({ record_classification: "TEST" }), false);
  });
  it("excludes explicit test-only fixtures", () => {
    assert.equal(isFinishedFilmCatalogueRecord({ record_classification: "PRODUCTION", external_ids: { test_only: true } }), false);
    assert.equal(isFinishedFilmCatalogueRecord({ record_classification: "PRODUCTION", external_ids: { test_only: "true" } }), false);
  });
  it("fails closed for unclassified records", () => {
    assert.equal(isFinishedFilmCatalogueRecord({
      submission_type: "finished_film",
      external_ids: {},
    }), false);
    assert.equal(isFinishedFilmCatalogueRecord({
      submission_type: "finished_film",
      record_classification: "UNCLASSIFIED",
      external_ids: {},
    }), false);
  });
  it("keeps explicitly reviewed production finished-film records", () => {
    assert.equal(isFinishedFilmCatalogueRecord({
      submission_type: "finished_film",
      record_classification: "PRODUCTION",
      external_ids: {},
    }), true);
    assert.equal(isFinishedFilmCatalogueRecord({
      submission_type: "finished_film",
      external_ids: { record_classification: "PRODUCTION" },
    }), true);
  });
});

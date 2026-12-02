import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isFinishedFilmCatalogueRecord } from "./catalogue-classification.ts";

describe("Studio finished-film catalogue", () => {
  it("keeps genuine finished-film records", () => {
    const concepts = new Set<string>();
    assert.equal(isFinishedFilmCatalogueRecord({ id: "film-1", submission_type: "finished_film" }, concepts), true);
    assert.equal(isFinishedFilmCatalogueRecord({ id: "film-2", submission_type: "finished_film" }, concepts), true);
  });

  it("does not show Story / Concept records as films", () => {
    assert.equal(isFinishedFilmCatalogueRecord({ id: "story-1", submission_type: "story_concept" }, new Set()), false);
  });

  it("fails closed for missing classification and misclassified concept-linked records", () => {
    assert.equal(isFinishedFilmCatalogueRecord({ id: "unknown" }, new Set()), false);
    assert.equal(isFinishedFilmCatalogueRecord({ id: "story-2", submission_type: "finished_film" }, new Set(["story-2"])), false);
  });

  it("fails closed when the concept-link index cannot be checked", () => {
    assert.equal(isFinishedFilmCatalogueRecord({ id: "film-3", submission_type: "finished_film" }, new Set(), false), false);
  });
});

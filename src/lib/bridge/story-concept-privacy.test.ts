import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toCreatorStoryConceptSubmission, type StoryConceptSubmission } from "./story-concept.ts";

const concept: StoryConceptSubmission = {
  id: "concept-1",
  title_id: "title-1",
  logline: "A story logline",
  synopsis: "A story synopsis",
  treatment_url: null,
  screenplay_url: null,
  genre: ["Drama"],
  estimated_budget_range: null,
  target_platforms: [],
  curation_status: "UNDER_REVIEW",
  admin_notes: "CONFIDENTIAL LEGAL REVIEW: do not disclose",
  introduced_to_buyers_at: null,
  created_at: "2026-11-29T00:00:00.000Z",
  updated_at: "2026-11-29T00:00:00.000Z",
};

describe("Creator/Studio Story Concept projection", () => {
  it("omits private reviewer notes from the owner-facing response", () => {
    const visible = toCreatorStoryConceptSubmission(concept);
    assert.equal("admin_notes" in visible, false);
    assert.equal(visible.curation_status, "UNDER_REVIEW");
    assert.equal(visible.logline, concept.logline);
  });
});

import test from "node:test";
import assert from "node:assert/strict";
import { formatInrFromPaise, HYBRID_BUSINESS_MODEL } from "./hybrid-business-model.ts";

test("finished film and basic story concept submissions are free", () => {
  assert.equal(HYBRID_BUSINESS_MODEL.finishedFilmSubmissionFeePaise, 0);
  assert.equal(HYBRID_BUSINESS_MODEL.storyConceptSubmissionFeePaise, 0);
});

test("optional concept development is priced at ₹999", () => {
  assert.equal(HYBRID_BUSINESS_MODEL.conceptDevelopmentServiceFeePaise, 99_900);
  assert.equal(formatInrFromPaise(HYBRID_BUSINESS_MODEL.conceptDevelopmentServiceFeePaise), "₹999");
});

test("finished film licensing remains negotiated per deal", () => {
  assert.equal(HYBRID_BUSINESS_MODEL.finishedFilmLicensing, "NEGOTIATED_PER_DEAL");
});

test("commercial formatter rejects invalid paise values", () => {
  assert.throws(() => formatInrFromPaise(-1), /Invalid commercial amount/);
  assert.throws(() => formatInrFromPaise(1.5), /Invalid commercial amount/);
});

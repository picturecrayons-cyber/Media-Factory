import assert from "node:assert/strict";
import test from "node:test";
import { calculateStoryConceptCheckoutTotals } from "./story-concept-pricing";

test("calculates ₹1,499 plus 18% GST in paise", () => {
  assert.deepEqual(calculateStoryConceptCheckoutTotals(18), {
    subtotalPaise: 149900,
    taxPaise: 26982,
    totalPaise: 176882,
    taxRatePercent: 18,
  });
});

test("keeps the GST rate configurable", () => {
  assert.equal(calculateStoryConceptCheckoutTotals(5).totalPaise, 157395);
});

test("rejects invalid tax rates instead of silently charging", () => {
  assert.throws(() => calculateStoryConceptCheckoutTotals(-1), /Invalid Story/);
  assert.throws(() => calculateStoryConceptCheckoutTotals(101), /Invalid Story/);
  assert.throws(() => calculateStoryConceptCheckoutTotals(Number.NaN), /Invalid Story/);
});

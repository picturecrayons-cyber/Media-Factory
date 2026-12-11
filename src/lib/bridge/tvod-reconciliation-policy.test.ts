import assert from "node:assert/strict";
import test from "node:test";
import { splitProviderFeeAndTax } from "./tvod-reconciliation-policy.ts";

test("provider fee amount excludes GST when GST is included in the provider fee total", () => {
  assert.deepEqual(splitProviderFeeAndTax(1180, 180), {
    feeExcludingTaxPaise: 1000,
    taxPaise: 180,
  });
});

test("provider fee split rejects invalid or inconsistent amounts", () => {
  assert.equal(splitProviderFeeAndTax(-1, 0), null);
  assert.equal(splitProviderFeeAndTax(100, -1), null);
  assert.equal(splitProviderFeeAndTax(100, 120), null);
  assert.equal(splitProviderFeeAndTax(Number.MAX_SAFE_INTEGER + 1, 0), null);
});

import test from "node:test";
import assert from "node:assert/strict";
import { requireServiceTaxConfiguration } from "./service-tax.ts";

test("service tax requires an explicit mapping for a requested service", () => {
  assert.deepEqual(
    requireServiceTaxConfiguration(
      [{ id: "tax-1", rate_percent: 18, service_code: "SUBTITLE" }],
      ["SUBTITLE"],
    ),
    { id: "tax-1", rate_percent: 18, service_code: "SUBTITLE" },
  );
});

test("generic tax rows do not apply to services", () => {
  assert.throws(
    () =>
      requireServiceTaxConfiguration(
        [{ id: "tax-1", rate_percent: 18, service_code: null }],
        ["SUBTITLE"],
      ),
    /explicit service tax mapping is required/,
  );
});

test("missing and ambiguous tax mappings fail closed", () => {
  assert.throws(
    () => requireServiceTaxConfiguration([], ["SUBTITLE"]),
    /explicit service tax mapping is required/,
  );
  assert.throws(
    () =>
      requireServiceTaxConfiguration(
        [
          { id: "tax-1", rate_percent: 18, service_code: "SUBTITLE" },
          { id: "tax-2", rate_percent: 12, service_code: "SUBTITLE" },
        ],
        ["SUBTITLE"],
      ),
    /explicit service tax mapping is required/,
  );
});

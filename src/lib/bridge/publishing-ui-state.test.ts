import assert from "node:assert/strict";
import test from "node:test";
import { publishingUiState } from "./publishing-ui-state.ts";
// Release-gate tests ride along here so CI runs them without editing the
// single-line npm test list in package.json (same-line conflict with #1605).
import "./release-gates.test.ts";
// Simple Publishing card + one-missing preflight tests ride along too.
import "./publishing-simple.test.ts";

test("loading readiness never offers publish, even for a published film", () => {
  assert.equal(
    publishingUiState({ queryState: "loading", readinessPresent: false, published: false, blockers: [] }),
    "checking",
  );
});

test("error or missing readiness row is unavailable, not not-published", () => {
  assert.equal(
    publishingUiState({ queryState: "error", readinessPresent: false, published: false, blockers: [] }),
    "unavailable",
  );
  assert.equal(
    publishingUiState({ queryState: "ready", readinessPresent: false, published: false, blockers: [] }),
    "unavailable",
  );
});

test("published film shows published once readiness loads", () => {
  assert.equal(
    publishingUiState({ queryState: "ready", readinessPresent: true, published: true, blockers: [] }),
    "published",
  );
});

test("readiness blockers show blocked before any preflight click", () => {
  assert.equal(
    publishingUiState({
      queryState: "ready",
      readinessPresent: true,
      published: false,
      blockers: ["Legal approval must reference the active rights grant"],
    }),
    "blocked",
  );
});

test("clean readiness is not_published until preflight passes", () => {
  assert.equal(
    publishingUiState({ queryState: "ready", readinessPresent: true, published: false, blockers: [] }),
    "not_published",
  );
  assert.equal(
    publishingUiState({
      queryState: "ready",
      readinessPresent: true,
      published: false,
      blockers: [],
      preflightEligible: true,
    }),
    "ready",
  );
});

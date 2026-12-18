import assert from "node:assert/strict";
import test from "node:test";
import { buildBridgeTitleSlug } from "./slug.ts";

test("normalizes a title name and uses the stable ID suffix", () => {
  assert.equal(buildBridgeTitleSlug("My Film: Part 2", "abcdef123456"), "my-film-part-2-abcdef");
});

test("uses the caller-specific fallback for names without Latin slug characters", () => {
  assert.equal(buildBridgeTitleSlug("മലയാളം", "1234567890", "concept"), "concept-123456");
});

test("limits the normalized name while preserving the ID suffix", () => {
  assert.equal(buildBridgeTitleSlug("A".repeat(80), "fedcba987654"), `${"a".repeat(48)}-fedcba`);
});

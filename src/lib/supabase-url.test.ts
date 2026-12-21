import assert from "node:assert/strict";
import test from "node:test";
import {
  BRIDGE_TESTING_SUPABASE_URL,
  BRIDGE_PRODUCTION_SUPABASE_URL,
  resolveBridgeSupabaseUrl,
  resolveCanonicalSupabaseUrl,
} from "./supabase-url.ts";

test("legacy resolver trims whitespace and trailing slashes", () => {
  assert.equal(resolveCanonicalSupabaseUrl("  https://example.supabase.co///  "), "https://example.supabase.co");
});
test("legacy resolver accepts either supported alias and matching aliases", () => {
  assert.equal(resolveCanonicalSupabaseUrl(undefined, "https://example.supabase.co"), "https://example.supabase.co");
  assert.equal(resolveCanonicalSupabaseUrl("https://example.supabase.co", undefined), "https://example.supabase.co");
  assert.equal(resolveCanonicalSupabaseUrl("https://example.supabase.co/", " https://example.supabase.co "), "https://example.supabase.co");
});
test("legacy resolver fails closed when aliases point at different projects", () => {
  assert.throws(() => resolveCanonicalSupabaseUrl("https://production.supabase.co", "https://staging.supabase.co"), /CONFIG_MISSING/);
});
test("Preview resolves only the approved Testing project with explicit staging marker", () => {
  assert.equal(resolveBridgeSupabaseUrl([BRIDGE_TESTING_SUPABASE_URL], "preview", "staging"), BRIDGE_TESTING_SUPABASE_URL);
});
test("Preview rejects missing or incorrect staging marker", () => {
  assert.throws(() => resolveBridgeSupabaseUrl([BRIDGE_TESTING_SUPABASE_URL], "preview", undefined), /BRIDGE_DATABASE_TARGET=staging/);
  assert.throws(() => resolveBridgeSupabaseUrl([BRIDGE_TESTING_SUPABASE_URL], "preview", "production"), /BRIDGE_DATABASE_TARGET=staging/);
});
test("Preview rejects Production or any unapproved Supabase project", () => {
  assert.throws(() => resolveBridgeSupabaseUrl([BRIDGE_PRODUCTION_SUPABASE_URL], "preview", "staging"), /approved Testing Supabase project/);
  assert.throws(() => resolveBridgeSupabaseUrl(["https://otherproject.supabase.co"], "preview", "staging"), /approved Testing Supabase project/);
});
test("Production remains pinned to the canonical Production project", () => {
  assert.equal(resolveBridgeSupabaseUrl([BRIDGE_PRODUCTION_SUPABASE_URL], "production"), BRIDGE_PRODUCTION_SUPABASE_URL);
  assert.equal(resolveBridgeSupabaseUrl([], "production"), BRIDGE_PRODUCTION_SUPABASE_URL);
  assert.throws(() => resolveBridgeSupabaseUrl([BRIDGE_TESTING_SUPABASE_URL], "production"), /canonical Production Supabase project/);
});
test("aliases must match in every environment", () => {
  assert.throws(() => resolveBridgeSupabaseUrl([BRIDGE_TESTING_SUPABASE_URL, BRIDGE_PRODUCTION_SUPABASE_URL], "preview", "staging"), /different projects/);
});

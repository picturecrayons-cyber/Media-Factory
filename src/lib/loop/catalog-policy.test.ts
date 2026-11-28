import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isPublicLoopCatalogEntryEligible } from "./catalog-policy.ts";

const now = Date.parse("2026-11-29T04:00:00.000Z");
const active = {
  authorization_status: "authorized",
  approved_at: "2026-11-28T12:00:00.000Z",
  revoked_at: null,
  window_start: "2026-11-28T00:00:00.000Z",
  window_end: "2027-11-28T23:59:59.999Z",
  status: "published",
  listed: true,
  published: true,
};

test("catalog includes only authorized, approved, active, listed and published Loop titles", () => {
  assert.equal(isPublicLoopCatalogEntryEligible(active, now), true);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, listed: false }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, published: false }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, status: "draft" }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, status: "archived" }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, revoked_at: "2026-11-29T01:00:00.000Z" }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, authorization_status: "revoked" }, now), false);
});

test("catalog excludes missing approval and malformed, future-only or expired windows", () => {
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, approved_at: null }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, window_start: "Invalid Date" }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, window_end: null }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, window_start: "2027-01-01T00:00:00.000Z" }, now), false);
  assert.equal(isPublicLoopCatalogEntryEligible({ ...active, window_end: "2026-11-29T03:59:59.999Z" }, now), false);
});

test("catalog SQL independently enforces listing, publication, revocation and grant matching", () => {
  const source = readFileSync(new URL("./catalog.ts", import.meta.url), "utf8");
  assert.match(source, /p\.authorization_status = 'authorized'/);
  assert.match(source, /p\.approved_at is not null/);
  assert.match(source, /p\.revoked_at is null/);
  assert.match(source, /l\.published = true and l\.listed = true/);
  assert.match(source, /l\.status in \('approved','published'\)/);
  assert.match(source, /r\.exclusivity = 'NON_EXCLUSIVE'/);
  assert.match(source, /r\.id::text = p\.metadata->>'rightsGrantId'/);
});

test("core catalog route has no semantic-embedding dependency that can fail on provider HTTP 402", () => {
  const source = readFileSync(new URL("./catalog.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /embedding|vectorSearch|semanticSearch/i);
  assert.match(source, /from loop_titles l/);
  assert.match(source, /return \{/);
});

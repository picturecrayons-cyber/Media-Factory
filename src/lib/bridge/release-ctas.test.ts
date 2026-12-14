import assert from "node:assert/strict";
import test from "node:test";
import { loopSublicenseWindow, marketplaceListingBlocker } from "./release-policy.ts";

test("marketplace listing waits until the title is licensing-ready", () => {
  assert.match(marketplaceListingBlocker("RIGHTS_REVIEW") ?? "", /licensing-ready/);
  assert.equal(marketplaceListingBlocker("LICENSING_READY"), null);
  assert.equal(marketplaceListingBlocker("LIVE_FOR_BUYERS"), null);
});

test("Loop sub-license uses the exact Bridge licence window", () => {
  const window = loopSublicenseWindow("2026-01-01T00:00:00.000Z", "2028-01-01T00:00:00.000Z");
  assert.equal(window.windowStart, "2026-01-01T00:00:00.000Z");
  assert.equal(window.windowEnd, "2028-01-01T00:00:00.000Z");
  assert.throws(() => loopSublicenseWindow("2020-01-01T00:00:00.000Z", "2021-01-01T00:00:00.000Z"), /expired/);
});

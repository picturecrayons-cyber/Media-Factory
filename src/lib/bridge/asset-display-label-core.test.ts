import assert from "node:assert/strict";
import test from "node:test";
import { defaultAssetDisplayLabel } from "./asset-display-label-core.ts";

test("screener assets are displayed as trailers without changing technical kind", () => {
  assert.equal(defaultAssetDisplayLabel("screener"), "Trailer");
});

test("censor certificate assets receive the explicit legal-document label", () => {
  assert.equal(defaultAssetDisplayLabel("censor_certificate"), "Censor Certificate");
});

test("known media kinds have stable human-readable labels", () => {
  assert.equal(defaultAssetDisplayLabel("streaming_copy"), "Streaming Copy");
  assert.equal(defaultAssetDisplayLabel("poster_vertical"), "Vertical Poster");
});

test("unknown kinds receive a readable fallback", () => {
  assert.equal(defaultAssetDisplayLabel("production_notes"), "Production Notes");
});

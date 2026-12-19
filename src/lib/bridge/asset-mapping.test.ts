import assert from "node:assert/strict";
import test from "node:test";
import { validateArtworkDimensions } from "./asset-mapping.ts";
import { rankFeaturedPosterAssets } from "./featured-poster-variant.ts";

test("poster cannot fill backdrop slot and vice versa", () => {
  assert.equal(validateArtworkDimensions("backdrop_horizontal", 1000, 1500).ok, false);
  assert.equal(validateArtworkDimensions("poster_vertical", 1920, 1080).ok, false);
  assert.equal(validateArtworkDimensions("backdrop_horizontal", 1920, 1080).ok, true);
  const low = validateArtworkDimensions("poster_vertical", 480, 720);
  assert.equal(low.ok, true); assert.ok(low.ok && low.warning);
});
test("backdrop variant serves only clean backdrop kind", () => {
  const assets = [
    { kind: "poster_horizontal", byte_size: 140_000 },
    { kind: "poster_vertical", byte_size: 140_000 },
  ];
  assert.equal(rankFeaturedPosterAssets(assets, "backdrop").length, 0);
  assert.equal(rankFeaturedPosterAssets(assets, "vertical")[0].kind, "poster_vertical");
  assert.equal(rankFeaturedPosterAssets(assets, "horizontal")[0].kind, "poster_horizontal");
});

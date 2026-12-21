import assert from "node:assert/strict";
import test from "node:test";
import {
  parseFeaturedPosterVariant,
  rankFeaturedPosterAssets,
} from "./featured-poster-variant.ts";

const assets = [
  { kind: "poster", byte_size: 18_607_442 },
  { kind: "poster_vertical", byte_size: 136_000 },
  { kind: "poster_horizontal", byte_size: 140_000 },
  { kind: "thumbnail", byte_size: 122_000 },
  { kind: "master", byte_size: 39_675_600_000 },
];

test("vertical slots get poster_vertical, never the 18 MB original or master", () => {
  const ranked = rankFeaturedPosterAssets(assets, "vertical");
  assert.equal(ranked[0].kind, "poster_vertical");
  assert.ok(ranked.every((a) => a.kind !== "master"));
});

test("horizontal slots get poster_horizontal for hero/modal/backdrop", () => {
  assert.equal(rankFeaturedPosterAssets(assets, "horizontal")[0].kind, "poster_horizontal");
});

test("never swaps orientation: vertical poster is not served horizontally", () => {
  const ranked = rankFeaturedPosterAssets(
    [{ kind: "poster", byte_size: 18_607_442 }],
    "horizontal",
  );
  assert.equal(ranked.length, 0);
});

test("variant parsing defaults to vertical", () => {
  assert.equal(parseFeaturedPosterVariant("horizontal"), "horizontal");
  assert.equal(parseFeaturedPosterVariant("HORIZONTAL"), "horizontal");
  assert.equal(parseFeaturedPosterVariant(null), "vertical");
  assert.equal(parseFeaturedPosterVariant("bogus"), "vertical");
});

test("newest replacement wins over older larger derivative", () => {
  const ranked = rankFeaturedPosterAssets(
    [
      { kind: "poster_vertical", byte_size: 200_000, created_at: "2026-01-01" },
      { kind: "poster_vertical", byte_size: 120_000, created_at: "2026-12-01" },
    ],
    "vertical",
  );
  assert.equal(ranked[0].byte_size, 120_000);
});

test("vertical slot never takes thumbnail/horizontal even when far smaller", () => {
  const ranked = rankFeaturedPosterAssets(
    [
      { kind: "poster", byte_size: 18_607_442 },
      { kind: "poster_horizontal", byte_size: 279_063 },
      { kind: "thumbnail", byte_size: 279_063 },
    ],
    "vertical",
  );
  assert.deepEqual(ranked.map((a) => a.kind), ["poster"]);
});

test("right-sized thumbnail beats 7 MB horizontal original", () => {
  const ranked = rankFeaturedPosterAssets(
    [
      { kind: "poster_horizontal", byte_size: 7_045_120 },
      { kind: "thumbnail", byte_size: 122_000 },
    ],
    "horizontal",
  );
  assert.equal(ranked[0].kind, "thumbnail");
});

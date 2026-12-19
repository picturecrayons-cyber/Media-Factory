import assert from "node:assert/strict";
import test from "node:test";
import {
  FEATURED_TITLES,
  UNKNOWN_FEATURED_STATE,
  featuredTitleBadge,
  featuredTitleMeta,
} from "./featured-titles.ts";

test("never claims clearance without valid rights, legal approval and QC pass", () => {
  for (const state of [
    UNKNOWN_FEATURED_STATE,
    { rightsValid: true, legalApproved: true, qcPassed: false },
    { rightsValid: true, legalApproved: false, qcPassed: true },
    { rightsValid: false, legalApproved: true, qcPassed: true },
  ]) {
    const badge = featuredTitleBadge(state);
    assert.equal(badge.cleared, false);
    assert.equal(badge.label, "Licensing enquiries open");
    assert.doesNotMatch(badge.label + badge.detail, /cleared/i);
  }
});

test("cleared badge only when rights, legal and QC all pass", () => {
  const badge = featuredTitleBadge({
    rightsValid: true,
    legalApproved: true,
    qcPassed: true,
  });
  assert.equal(badge.cleared, true);
  assert.match(badge.label, /cleared/i);
});

test("featured list is the three submitted films with public-safe fields only", () => {
  assert.deepEqual(
    FEATURED_TITLES.map((t) => t.title),
    [
      "Jananam 1947 Pranayam Thudarunnu",
      "Pranayam 1947",
      "Malayalakkara Residency",
    ],
  );
  for (const title of FEATURED_TITLES) {
    const serialized = JSON.stringify(title);
    assert.doesNotMatch(serialized, /@|agreement|master|playback|owner/i);
    if (title.posterPath) assert.match(title.posterPath, /^\/posters\//);
  }
});

test("meta omits unknown year and runtime instead of inventing them", () => {
  const pranayam = FEATURED_TITLES[1];
  assert.equal(featuredTitleMeta(pranayam), "Telugu · Drama");
  assert.equal(
    featuredTitleMeta(FEATURED_TITLES[2]),
    "Malayalam · 2014 · 129 min · Comedy",
  );
});

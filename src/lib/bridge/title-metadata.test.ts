import assert from "node:assert/strict";
import test from "node:test";
import {
  hasVerifiedArtworkProvenance,
  metadataFieldState,
  normalizeCredits,
  normalizeGenres,
  projectVerifiedPublicMetadata,
} from "./title-metadata.ts";

test("normalizeCredits accepts role and legacy job, canonicalises and dedupes", () => {
  assert.deepEqual(
    normalizeCredits([
      { job: "Director", name: " Abijith Asokan " },
      { role: "director", name: "Abijith Asokan" },
      { role: "Producer", name: "Producer One" },
      { job: "actor", name: "Cast One" },
      { role: "", name: "Nobody" },
      { name: "No role" },
      "junk",
    ]),
    [
      { role: "Director", name: "Abijith Asokan" },
      { role: "Producer", name: "Producer One" },
      { role: "Cast", name: "Cast One" },
    ],
  );
  assert.deepEqual(normalizeCredits(null), []);
  assert.deepEqual(normalizeGenres(["Drama", { name: " drama " }, "", "Thriller"]), [
    "Drama",
    "Thriller",
  ]);
});

test("verified projection fills description/director/producer/cast/genre/original title", () => {
  const projected = projectVerifiedPublicMetadata({
    metadataVerified: true,
    description: null,
    longSynopsis: null,
    synopsis: "A verified synopsis.",
    originalTitle: "Jananam 1947 Pranayam Thudarunnu",
    genres: ["Drama"],
    credits: [
      { job: "Director", name: "Abijith Asokan" },
      { role: "Producer", name: "Producer One" },
      { role: "Cast", name: "Cast One" },
    ],
  });
  assert.equal(projected.description, "A verified synopsis.");
  assert.equal(projected.director, "Abijith Asokan");
  assert.equal(projected.producer, "Producer One");
  assert.deepEqual(projected.cast, ["Cast One"]);
  assert.deepEqual(projected.genres, ["Drama"]);
  assert.equal(projected.original_title, "Jananam 1947 Pranayam Thudarunnu");
});

test("unverified or missing metadata is withheld, never invented", () => {
  const source = {
    synopsis: "Copy",
    credits: [{ job: "Director", name: "X" }],
    genres: ["Drama"],
  };
  assert.deepEqual(projectVerifiedPublicMetadata(source), {
    description: null,
    original_title: null,
    director: null,
    producer: null,
    cast: [],
    genres: [],
    credits: [],
  });
  const verifiedButMissing = projectVerifiedPublicMetadata({ metadataVerified: true });
  assert.equal(verifiedButMissing.description, null);
  assert.deepEqual(verifiedButMissing.genres, []);
  assert.equal(metadataFieldState(false, true), "missing");
  assert.equal(metadataFieldState(true, false), "unverified");
  assert.equal(metadataFieldState(true, true), "verified");
});

test("artwork provenance requires OCI verified key, timestamp and SHA-256", () => {
  const verified = {
    storage_provider: "OCI",
    storage_bucket: "bucket",
    verified_object_key: "poster.verified/1",
    storage_verified_at: "2026-12-26T00:00:00Z",
    checksum_sha256: "a".repeat(64),
    byte_size: 123,
  };
  assert.equal(hasVerifiedArtworkProvenance(verified), true);
  // Bare s3_key shape (no provenance columns) is unverified.
  assert.equal(hasVerifiedArtworkProvenance({ byte_size: 123 }), false);
  assert.equal(hasVerifiedArtworkProvenance({ ...verified, checksum_sha256: null }), false);
  assert.equal(hasVerifiedArtworkProvenance({ ...verified, storage_verified_at: null }), false);
  assert.equal(hasVerifiedArtworkProvenance({ ...verified, verified_object_key: null }), false);
  assert.equal(hasVerifiedArtworkProvenance({ ...verified, storage_provider: "AWS" }), false);
  assert.equal(hasVerifiedArtworkProvenance(null), false);
});

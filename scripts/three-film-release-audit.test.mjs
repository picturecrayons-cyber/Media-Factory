import test from "node:test";
import assert from "node:assert/strict";
import { RELEASE_FILMS, hasWorldwideTvodGrant, ditCopiesMatch } from "./three-film-release-audit-core.mjs";

test("audit is pinned to exactly the three canonical release titles", () => {
  assert.deepEqual(RELEASE_FILMS.map((film) => film.name), ["Jananam", "Pranayam", "Malayalakkara"]);
  assert.equal(new Set(RELEASE_FILMS.map((film) => film.id)).size, 3);
});

test("rights grant requires active worldwide TVOD scope, original language and explicit dates", () => {
  const now = new Date("2026-12-05T00:00:00.000Z");
  const grant = {
    status: "VALID", territories: ["WORLDWIDE"], languages: ["MALAYALAM"], media: ["TVOD"],
    window_start: "2026-01-01T00:00:00.000Z", window_end: "2027-01-01T00:00:00.000Z",
  };
  assert.equal(hasWorldwideTvodGrant(grant, "Malayalam", now), true);
  assert.equal(hasWorldwideTvodGrant(grant, "Telugu", now), false);
  assert.equal(hasWorldwideTvodGrant({ ...grant, territories: ["IN"] }, "Malayalam", now), false);
  assert.equal(hasWorldwideTvodGrant({ ...grant, window_end: null }, "Malayalam", now), false);
  assert.equal(hasWorldwideTvodGrant({ ...grant, status: "DRAFT" }, "Malayalam", now), false);
  assert.equal(hasWorldwideTvodGrant({ ...grant, window_end: "2026-12-04T00:00:00.000Z" }, "Malayalam", now), false);
});

test("DIT requires signed-off session and matching verified Primary and Recovery manifests", () => {
  const session = { status: "SIGNED_OFF", signed_off_by: "reviewer", signed_off_at: "2026-12-01T00:00:00Z",
    source_manifest_sha256: "a".repeat(64), source_file_count: 3, source_total_bytes: "300" };
  const copies = ["PRIMARY", "RECOVERY"].map((copy_type) => ({ copy_type, verified: true,
    manifest_sha256: session.source_manifest_sha256, file_count: 3, total_bytes: "300" }));
  assert.equal(ditCopiesMatch(session, copies), true);
  assert.equal(ditCopiesMatch(session, copies.filter((copy) => copy.copy_type !== "RECOVERY")), false);
  assert.equal(ditCopiesMatch({ ...session, status: "READY_FOR_SIGNOFF" }, copies), false);
  assert.equal(ditCopiesMatch(session, copies.map(copy => ({...copy, manifest_sha256:"b".repeat(64)}))), false);
  assert.equal(ditCopiesMatch(session, copies.map(copy => ({...copy, file_count:2}))), false);
});

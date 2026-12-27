import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveReleaseGates,
  ownerAcceptedLegalPending,
  releaseGateRows,
  OWNER_ACCEPTED_LEGAL_PENDING_LABEL,
} from "./release-gates.ts";

const base = {
  ownerAccepted: false,
  legalApproved: false,
  rightsGrantValid: false,
  artworkProvenanceVerified: false,
  qcApproved: false,
  published: false,
  playbackPath: null,
};

test("owner accepted with legal pending is its own headline state", () => {
  const gates = deriveReleaseGates({ ...base, ownerAccepted: true });
  assert.equal(ownerAcceptedLegalPending(gates, false), true);
  assert.equal(OWNER_ACCEPTED_LEGAL_PENDING_LABEL, "OWNER ACCEPTED — LEGAL REVIEW PENDING");
  // Owner acceptance does not imply any other gate.
  assert.equal(gates.legalApproved, false);
  assert.equal(gates.rightsGrantValid, false);
  assert.equal(gates.playbackReady, false);
});

test("legal approval or publication clears the legal-pending headline", () => {
  const approved = deriveReleaseGates({ ...base, ownerAccepted: true, legalApproved: true });
  assert.equal(ownerAcceptedLegalPending(approved, false), false);
  const published = deriveReleaseGates({ ...base, ownerAccepted: true, published: true, playbackPath: "film/master.m3u8" });
  assert.equal(ownerAcceptedLegalPending(published, true), false);
});

test("playback is never ready before publication with a playback path", () => {
  assert.equal(deriveReleaseGates({ ...base, playbackPath: "film/master.m3u8" }).playbackReady, false);
  assert.equal(deriveReleaseGates({ ...base, published: true }).playbackReady, false);
  assert.equal(deriveReleaseGates({ ...base, published: true, playbackPath: "  " }).playbackReady, false);
  assert.equal(
    deriveReleaseGates({ ...base, published: true, playbackPath: "film/master.m3u8" }).playbackReady,
    true,
  );
});

test("gate rows list every gate separately with pass/pending", () => {
  const rows = releaseGateRows(
    deriveReleaseGates({
      ownerAccepted: true,
      legalApproved: false,
      rightsGrantValid: false,
      artworkProvenanceVerified: true,
      qcApproved: false,
      published: false,
      playbackPath: null,
    }),
  );
  assert.deepEqual(
    rows.map((r) => [r.label, r.stateLabel]),
    [
      ["Owner acceptance", "Passed"],
      ["Legal approval", "Pending"],
      ["Rights grant VALID", "Pending"],
      ["Artwork provenance", "Passed"],
      ["QC", "Pending"],
      ["Playback", "Pending"],
    ],
  );
});

test("published film with all gates shows every gate passed", () => {
  const rows = releaseGateRows(
    deriveReleaseGates({
      ownerAccepted: true,
      legalApproved: true,
      rightsGrantValid: true,
      artworkProvenanceVerified: true,
      qcApproved: true,
      published: true,
      playbackPath: "film/master.m3u8",
    }),
  );
  assert.equal(rows.every((r) => r.passed && r.stateLabel === "Passed"), true);
});

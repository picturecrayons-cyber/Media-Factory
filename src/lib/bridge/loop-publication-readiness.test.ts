import assert from "node:assert/strict";
import test from "node:test";
import { evaluateLoopPublicationReadiness } from "./loop-publication-readiness.ts";

const now = new Date("2026-12-12T00:00:00.000Z");
const grant = {
  id: "grant-1",
  title_id: "title-1",
  status: "VALID",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  media: ["OTT", "TVOD"],
  window_start: "2026-01-01T00:00:00.000Z",
  window_end: "2027-12-31T23:59:59.000Z",
  exclusivity: "NON_EXCLUSIVE",
  evidence: [{
    commercialTerms: {
      rightsOwnerSharePct: 80,
      distributorSharePct: 20,
      exploitationModel: "TVOD",
      agreementVersion: "film-tvod-v1",
    },
  }],
};
const license = {
  id: "license-1",
  rights_grant_id: "grant-1",
  effective_at: grant.window_start,
  expires_at: grant.window_end,
  agreement_version: "film-tvod-v1",
  rights_owner_share_percent: 80,
  distributor_share_percent: 20,
};
const completeTitle = {
  id: "title-1",
  name: "Film",
  status: "LICENSED",
  language: "Malayalam",
  synopsis: "Complete title synopsis.",
  content_type: "Film",
  year: 2024,
  runtime_minutes: 106,
  master_key: "oci/master",
  poster_key: "oci/poster",
  qc_approved: true,
  legal_grant_ids: ["grant-1"],
  active_license: license,
  publication: null,
  ott_preparation_status: "READY",
  packaging_status: "COMPLETE",
  curation_status: "APPROVED",
  delivery_status: "READY",
};

test("fully approved title enters Ready before any Loop publication row exists", () => {
  const result = evaluateLoopPublicationReadiness(completeTitle, [grant], now);
  assert.equal(result.ready, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.grantId, "grant-1");
});

test("does not require a publication row or Loop projection for a new eligible candidate", () => {
  const result = evaluateLoopPublicationReadiness({
    ...completeTitle,
    publication: null,
  }, [grant], now);
  assert.equal(result.ready, true);
});

test("fails closed without an owner-accepted and approved title licence", () => {
  const result = evaluateLoopPublicationReadiness({
    ...completeTitle,
    active_license: null,
  }, [grant], now);
  assert.equal(result.ready, false);
  assert.ok(result.blockers.some((reason) => reason.includes("title licence")));
});

test("fails closed when Legal approval does not reference the exact grant", () => {
  const result = evaluateLoopPublicationReadiness({
    ...completeTitle,
    legal_grant_ids: ["different-grant"],
  }, [grant], now);
  assert.equal(result.ready, false);
  assert.ok(result.blockers.some((reason) => reason.includes("exact rights grant")));
});

test("fails closed on title language mismatch against the grant", () => {
  const result = evaluateLoopPublicationReadiness({
    ...completeTitle,
    language: "Telugu",
  }, [grant], now);
  assert.equal(result.ready, false);
  assert.ok(result.blockers.some((reason) => reason.includes("language")));
});

test("fails closed when grant is revoked, wrong-title or missing", () => {
  for (const invalidGrant of [
    { ...grant, status: "REVOKED" },
    { ...grant, title_id: "other-title" },
  ]) {
    assert.equal(evaluateLoopPublicationReadiness(completeTitle, [invalidGrant], now).ready, false);
  }
  assert.equal(evaluateLoopPublicationReadiness(completeTitle, [], now).ready, false);
});

test("fails closed when the grant does not cover TVOD", () => {
  const result = evaluateLoopPublicationReadiness(
    completeTitle,
    [{ ...grant, media: ["OTT", "SVOD"] }],
    now,
  );
  assert.equal(result.ready, false);
});

test("fails closed when license dates differ from the grant or are inactive", () => {
  const mismatched = { ...completeTitle, active_license: { ...license, expires_at: "2027-06-01T00:00:00.000Z" } };
  assert.equal(evaluateLoopPublicationReadiness(mismatched, [grant], now).ready, false);
  const expiredGrant = { ...grant, window_end: "2026-12-01T00:00:00.000Z" };
  assert.equal(evaluateLoopPublicationReadiness(completeTitle, [expiredGrant], now).ready, false);
});

test("fails closed when commercial shares or agreement version do not match", () => {
  const result = evaluateLoopPublicationReadiness({
    ...completeTitle,
    active_license: { ...license, distributor_share_percent: 25 },
  }, [grant], now);
  assert.equal(result.ready, false);
});

test("fails closed when QC or any release certification is incomplete", () => {
  const incomplete = [
    { ...completeTitle, qc_approved: false },
    { ...completeTitle, ott_preparation_status: "PENDING" },
    { ...completeTitle, packaging_status: "PENDING" },
    { ...completeTitle, curation_status: "PENDING" },
    { ...completeTitle, delivery_status: "PENDING" },
    { ...completeTitle, master_key: null },
    { ...completeTitle, poster_key: null },
  ];
  for (const title of incomplete) {
    assert.equal(evaluateLoopPublicationReadiness(title, [grant], now).ready, false);
  }
});

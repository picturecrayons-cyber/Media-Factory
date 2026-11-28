import assert from "node:assert/strict";
import test from "node:test";
import { assertPublicationCanExtend, findCoveringRightsGrant, findCoveringRightsGrants, type BridgeRightsGrant } from "./rights-coverage.ts";

const baseGrant: BridgeRightsGrant = {
  id: "grant-1",
  grant_type: "DISTRIBUTION",
  status: "VALID",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  media: ["OTT"],
  window_start: "2026-01-01T00:00:00.000Z",
  window_end: "2027-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
};

const request = {
  destination: "CRAYONS_LOOP" as const,
  territories: ["IN"],
  languages: ["Malayalam"],
  exploitationModels: ["TVOD"],
  windowStart: "2026-10-01T00:00:00.000Z",
  windowEnd: "2026-12-01T00:00:00.000Z",
  now: new Date("2026-09-30T00:00:00.000Z"),
};

test("accepts an active worldwide OTT grant that covers the requested window", () => {
  assert.equal(findCoveringRightsGrant([baseGrant], request)?.id, "grant-1");
});

test("fails closed when there is no rights grant", () => {
  assert.equal(findCoveringRightsGrant([], request), null);
});

test("rejects omitted or null publication ends under a finite grant", () => {
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowEnd: undefined }), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowEnd: null }), null);
});

test("rejects missing grant and publication validity bounds", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, window_start: null }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, window_end: null }], request), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowStart: null }), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowEnd: null }), null);
});

test("accepts a publication ending exactly at the grant end", () => {
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowEnd: "2027-01-01T00:00:00.000Z" })?.id, "grant-1");
});

test("generic OTT and streaming labels never imply Loop TVOD permission", () => {
  for (const token of ["OTT", "STREAMING", "DIGITAL", "ALL", "*"]) {
    const grant = { ...baseGrant, media: [token, "TVOD"] };
    assert.equal(findCoveringRightsGrant([grant], request), null);
  }
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, media: ["CRAYONS_LOOP", "SVOD"] }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, media: ["CRAYONS_LOOP"] }], request), null);
});

test("rejects expired or revoked grants", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, status: "EXPIRED" }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, status: "REVOKED" }], request), null);
});

test("rejects territory and language mismatches", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, territories: ["US"] }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, languages: ["English"] }], request), null);
});

test("rejects media/exploitation mismatches", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, media: ["THEATRICAL"] }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, media: ["CRAYONS_LOOP", "SVOD"] }], request), null);
});

test("rejects a publication window outside the grant", () => {
  assert.equal(
    findCoveringRightsGrant(
      [baseGrant],
      { ...request, windowEnd: "2027-02-01T00:00:00.000Z" }
    ),
    null
  );
});


test("rejects a temporally expired grant even when its status is still VALID", () => {
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, now: new Date("2028-01-01T00:00:00.000Z") }), null);
});

test("rejects malformed and reversed rights windows", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, window_end: "invalid" }], request), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowEnd: request.windowStart }), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowStart: "invalid" }), null);
});

test("rejects empty publication dimensions", () => {
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, territories: [] }), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, languages: ["  "] }), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, exploitationModels: [] }), null);
});

test("extension requires current rights coverage for the entire new window", () => {
  assert.equal(findCoveringRightsGrant([], request), null);
  assert.equal(findCoveringRightsGrant([baseGrant], { ...request, windowEnd: "2027-02-01T00:00:00.000Z" }), null);
  assert.equal(findCoveringRightsGrant([baseGrant], request)?.id, "grant-1");
});

test("extension cannot restore suspended revoked expired or pending publications", () => {
  for (const status of ["SUSPENDED", "REVOKED", "EXPIRED", "PENDING", "FAILED"]) {
    assert.throws(() => assertPublicationCanExtend(status, null), /fresh authorization/);
  }
  assert.throws(() => assertPublicationCanExtend("live", "2026-09-29T00:00:00.000Z"), /fresh authorization/);
  assert.doesNotThrow(() => assertPublicationCanExtend("live", null));
  assert.doesNotThrow(() => assertPublicationCanExtend("authorized", null));
});

test("ambiguous matching grants never select the first arbitrary candidate", () => {
  const matches = [baseGrant, { ...baseGrant, id: "grant-2" }];
  assert.equal(findCoveringRightsGrants(matches, request).length, 2);
  assert.equal(findCoveringRightsGrant(matches, request), null);
});

test("only distribution grants can authorize Loop publication", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, grant_type: "LANGUAGE" }], request), null);
});

test("rejects a future-only license grant even when the requested publication is scheduled inside it", () => {
  const futureGrant = {
    ...baseGrant,
    window_start: "2090-01-01T00:00:00.000Z",
    window_end: "2091-01-01T00:00:00.000Z",
  };
  assert.equal(findCoveringRightsGrant([futureGrant], {
    ...request,
    windowStart: "2090-02-01T00:00:00.000Z",
    windowEnd: "2090-03-01T00:00:00.000Z",
  }), null);
});


test("does not treat broad territory or language wildcards as exact Loop TVOD rights", () => {
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, territories: ["GLOBAL"] }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, territories: ["ALL"] }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, languages: ["ALL"] }], request), null);
  assert.equal(findCoveringRightsGrant([{ ...baseGrant, languages: ["*"] }], request), null);
});

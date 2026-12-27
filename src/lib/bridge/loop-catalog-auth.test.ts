import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  LOOP_CATALOG_FIELDS,
  LOOP_CATALOG_REQUEST_BODY,
  handleLoopCatalogRequest,
  projectLoopCatalogRows,
  verifyLoopCatalogRequest,
} from "./loop-catalog.ts";

const secret = "loop-catalog-test-secret";
const timestamp = "1795910400";
const nowMs = 1795910400000;
const sign = (body: string, ts: string, key: string) =>
  createHmac("sha256", key).update(ts + "." + body).digest("hex");
const signature = sign(LOOP_CATALOG_REQUEST_BODY, timestamp, secret);

function signedRequest(overrides: Record<string, string> = {}): Request {
  return new Request("https://bridge.example/api/loop/catalog", {
    headers: {
      "x-loop-timestamp": timestamp,
      "x-loop-signature": signature,
      "x-loop-request": LOOP_CATALOG_REQUEST_BODY,
      ...overrides,
    },
  });
}

const publishedRow: Record<string, unknown> = {
  id: "loop-1",
  bridge_title_id: "bridge-1",
  slug: "jananam-1947",
  title: "Jananam 1947",
  status: "published",
  listed: true,
  published: true,
  access_tier: "TVOD",
  tvod_rental_price: 99,
  poster_available: true,
  poster_verified: true,
  backdrop_available: true,
  backdrop_verified: false,
  // Internal data that must never reach Loop:
  rights_grant_id: "grant-secret",
  revenue_split_percent: 80,
  owner_email: "owner@example.com",
  legal_case_id: "legal-secret",
  agreement_document_id: "agreement-secret",
  poster_path: "private/poster.jpg",
  master_object_key: "private/master.mp4",
};

test("verify accepts the exact signed GET contract inside the timestamp window", () => {
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, signature, secret, nowMs), true);
  // Boundary: exactly 60s of skew is still inside the replay window.
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, signature, secret, nowMs + 60_000), true);
});

test("verify rejects tampering, replay, malformed input and wrong secret", () => {
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY + " ", timestamp, signature, secret, nowMs), false);
  assert.equal(
    verifyLoopCatalogRequest(JSON.stringify({ method: "POST", path: "/api/loop/catalog" }), timestamp, sign(JSON.stringify({ method: "POST", path: "/api/loop/catalog" }), timestamp, secret), secret, nowMs),
    false,
  );
  // Replay: a captured signature is useless after the 60s window.
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, signature, secret, nowMs + 61_000), false);
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, signature, secret, nowMs - 61_000), false);
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, "not-a-time", signature, secret, nowMs), false);
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, "bad", secret, nowMs), false);
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, signature, "wrong-secret", nowMs), false);
  assert.equal(verifyLoopCatalogRequest(LOOP_CATALOG_REQUEST_BODY, timestamp, signature, "", nowMs), false);
});

test("handler fails closed with 503 when LOOP_CATALOG_SHARED_SECRET is not configured", async () => {
  let fetched = false;
  const res = await handleLoopCatalogRequest(signedRequest(), {
    secret: undefined,
    nowMs,
    fetchRows: async () => { fetched = true; return [publishedRow]; },
  });
  assert.equal(res.status, 503);
  assert.equal(fetched, false);
});

test("handler rejects unsigned/invalid requests with 401 and never reads the catalogue", async () => {
  let fetched = false;
  const deps = {
    secret,
    nowMs,
    fetchRows: async () => { fetched = true; return [publishedRow]; },
  };
  for (const req of [
    new Request("https://bridge.example/api/loop/catalog"),
    signedRequest({ "x-loop-signature": "0".repeat(64) }),
    signedRequest({ "x-loop-request": JSON.stringify({ method: "GET", path: "/api/loop/media" }) }),
    signedRequest({ "x-loop-timestamp": "1795910200" }),
  ]) {
    const res = await handleLoopCatalogRequest(req, deps);
    assert.equal(res.status, 401);
  }
  assert.equal(fetched, false);
});

test("handler returns only authorized published rows through the public allowlist", async () => {
  const rows = [
    publishedRow,
    { ...publishedRow, id: "loop-2", published: false },
    { ...publishedRow, id: "loop-3", listed: false },
    { ...publishedRow, id: "loop-4", status: "draft" },
    { ...publishedRow, id: "loop-5", status: "revoked" },
  ];
  const res = await handleLoopCatalogRequest(signedRequest(), {
    secret,
    nowMs,
    fetchRows: async () => rows,
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const body = await res.json() as { success: boolean; count: number; titles: Array<Record<string, unknown>> };
  assert.equal(body.success, true);
  assert.equal(body.count, 1);
  assert.deepEqual(Object.keys(body.titles[0]).sort(), [...LOOP_CATALOG_FIELDS].sort());
  assert.equal(body.titles[0].title, "Jananam 1947");
  for (const internal of ["rights_grant_id", "revenue_split_percent", "owner_email", "legal_case_id", "agreement_document_id", "poster_path", "master_object_key"]) {
    assert.equal(internal in body.titles[0], false, `${internal} must not leak`);
  }
});

test("handler fails closed with 503 when the authoritative catalogue is unavailable", async () => {
  const res = await handleLoopCatalogRequest(signedRequest(), {
    secret,
    nowMs,
    fetchRows: async () => { throw new Error("db unavailable"); },
  });
  assert.equal(res.status, 503);
});

test("catalogue output is TVOD-only ₹99 even with legacy SVOD metadata", () => {
  const [row] = projectLoopCatalogRows([{
    ...publishedRow,
    access_tier: "SVOD",
    tvod_rental_price: 499,
    included_with_plan: true,
    exploitation_models: ["TVOD", "SVOD"],
  }]);
  assert.equal(row.access_tier, "TVOD");
  assert.equal(row.tvod_rental_price, 99);
  assert.equal(row.included_with_plan, false);
  assert.deepEqual(row.exploitation_models, ["TVOD"]);
});

test("verified Bridge metadata projects director/producer/cast/genres/original title", () => {
  const [row] = projectLoopCatalogRows([{
    ...publishedRow,
    description: null,
    bridge_synopsis: "Verified synopsis.",
    original_title: "Jananam 1947 Pranayam Thudarunnu",
    genres: ["Drama"],
    credits: [
      { job: "Director", name: "Abijith Asokan" },
      { role: "Producer", name: "Producer One" },
      { role: "Cast", name: "Cast One" },
    ],
    metadata_verified: true,
  }]);
  assert.equal(row.description, "Verified synopsis.");
  assert.equal(row.director, "Abijith Asokan");
  assert.equal(row.producer, "Producer One");
  assert.deepEqual(row.cast, ["Cast One"]);
  assert.deepEqual(row.genres, ["Drama"]);
  assert.equal(row.original_title, "Jananam 1947 Pranayam Thudarunnu");
  assert.equal(row.poster_available, true);
  // Backdrop availability follows the authorized catalogue row even
  // without strict OCI provenance; provenance is the separate admin
  // Verified/Unverified signal, not a public-availability gate.
  assert.equal(row.backdrop_available, true);
});

test("unverified metadata is withheld but authorized artwork stays available", () => {
  const [row] = projectLoopCatalogRows([{
    ...publishedRow,
    description: "Unverified copy",
    bridge_synopsis: "Unverified synopsis",
    original_title: "Unverified title",
    genres: ["Drama"],
    credits: [{ job: "Director", name: "Abijith Asokan" }],
    metadata_verified: false,
    poster_verified: false,
  }]);
  assert.equal(row.description, null);
  assert.equal(row.director, null);
  assert.equal(row.producer, null);
  assert.deepEqual(row.cast, []);
  assert.deepEqual(row.genres, []);
  assert.equal(row.original_title, null);
  // Existing authorized poster (Jananam shape: poster_available true,
  // provenance unverified) must not disappear from the public
  // catalogue; admin preview still reports it Unverified.
  assert.equal(row.poster_available, true);
  assert.equal(row.backdrop_available, true);
  for (const internal of ["metadata_verified", "poster_verified", "backdrop_verified", "bridge_synopsis", "long_synopsis"]) {
    assert.equal(internal in row, false, `${internal} must not leak`);
  }
});

test("skip_markers pass through only when Bridge supplied verified ranges", () => {
  const markers = [{ kind: "intro", start_seconds: 12, end_seconds: 48 }];
  const [withMarkers] = projectLoopCatalogRows([{ ...publishedRow, skip_markers: markers }]);
  assert.deepEqual(withMarkers.skip_markers, markers);
  const [without] = projectLoopCatalogRows([{ ...publishedRow }]);
  assert.equal(without.skip_markers, null);
});

import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { handleLoopCatalogRequest, type PublicCatalogRow } from "./loop-catalog-handler.ts";

const secret = "catalog-test-secret";
const timestamp = "1795910400";
const nowMs = 1795910400000;
const body = JSON.stringify({ operation: "public_catalog" });

function request(rawBody = body, signedTimestamp = timestamp, signature?: string) {
  const signed = signature ?? createHmac("sha256", secret)
    .update(signedTimestamp + "." + rawBody)
    .digest("hex");
  return new Request("https://bridge.example/api/loop/catalog", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bridge-timestamp": signedTimestamp,
      "x-bridge-signature": signed,
    },
    body: rawBody,
  });
}

const title: PublicCatalogRow = {
  id: "loop-title-1",
  bridge_title_id: "bridge-title-1",
  slug: "sample-film",
  title: "Sample Film",
  synopsis: null,
  description: null,
  content_type: "FILM",
  language: "Malayalam",
  year: 2026,
  duration_minutes: 100,
  maturity_rating: "U",
  director: null,
  is_original: false,
  original_badge: null,
  status: "PUBLISHED",
  listed: true,
  published: true,
  featured: false,
  access_tier: "TVOD",
  tvod_rental_price: 99,
  included_with_plan: false,
  poster_available: true,
  backdrop_available: true,
  trailer_available: false,
  territories: ["WORLDWIDE"],
  exploitation_models: ["TVOD"],
  window_start: "2026-01-01T00:00:00.000Z",
  window_end: "2029-01-01T00:00:00.000Z",
};

test("missing shared secret fails closed without querying the catalogue", async () => {
  let queried = false;
  const response = await handleLoopCatalogRequest(request(), {
    secret: " ",
    loadCatalog: async () => { queried = true; return [title]; },
    nowMs,
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json() as any).code, "CATALOG_INTEGRATION_NOT_CONFIGURED");
  assert.equal(queried, false);
});

test("rejects altered body, invalid signature, stale timestamp and non-exact operation", async () => {
  const loadCatalog = async () => [title];
  const altered = await handleLoopCatalogRequest(request(body + " "), { secret, loadCatalog, nowMs });
  assert.equal(altered.status, 401);

  const invalid = await handleLoopCatalogRequest(request(body, timestamp, "a".repeat(64)), { secret, loadCatalog, nowMs });
  assert.equal(invalid.status, 401);

  const staleTimestamp = "1795910520";
  const stale = await handleLoopCatalogRequest(request(body, staleTimestamp), { secret, loadCatalog, nowMs });
  assert.equal(stale.status, 401);

  const otherOperation = JSON.stringify({ operation: "all_titles" });
  const other = await handleLoopCatalogRequest(request(otherOperation), { secret, loadCatalog, nowMs });
  assert.equal(other.status, 401);
});

test("returns only the Bridge-authorized public catalogue projection and disables caching", async () => {
  let queryCount = 0;
  const unsafeTitle = {
    ...title,
    internal_rights_clause: 'PRIVATE',
    revenue_share: 50,
    owner_email: 'owner@example.invalid',
    oci_object_key: 'private/object/key',
  } as any;
  const response = await handleLoopCatalogRequest(request(), {
    secret,
    loadCatalog: async () => { queryCount += 1; return [unsafeTitle]; },
    nowMs,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json() as any;
  assert.equal(payload.success, true);
  assert.equal(payload.source, "bridge_authorized_catalog");
  assert.equal(payload.count, 1);
  assert.deepEqual(payload.titles, [title]);
  assert.deepEqual(Object.keys(payload.titles[0]).sort(), Object.keys(title).sort());
  for (const privateField of ['internal_rights_clause', 'revenue_share', 'owner_email', 'oci_object_key']) {
    assert.equal(privateField in payload.titles[0], false);
  }
  assert.equal(queryCount, 1);
});

test("a repeated request inside the timestamp window is a read-only replay with no mutation path", async () => {
  let readCount = 0;
  const loadCatalog = async () => { readCount += 1; return [title]; };
  const first = await handleLoopCatalogRequest(request(), { secret, loadCatalog, nowMs });
  const firstPayload = await first.json();
  const second = await handleLoopCatalogRequest(request(), { secret, loadCatalog, nowMs });
  const secondPayload = await second.json();
  assert.deepEqual(secondPayload, firstPayload);
  assert.equal(readCount, 2);
});

test("Bridge database failure returns 503 and never fabricates an empty catalogue", async () => {
  const response = await handleLoopCatalogRequest(request(), {
    secret,
    loadCatalog: async () => { throw new Error("database unavailable"); },
    nowMs,
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json() as any).code, "BRIDGE_CATALOG_UNAVAILABLE");
});

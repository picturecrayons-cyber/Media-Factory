import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { handleLoopCatalogRequest, type PublicCatalogRow } from "./loop-catalog-handler.ts";

const secret = "catalog-test-secret";
const nowMs = 1795910400000;
const timestamp = String(Math.floor(nowMs / 1000));
const rawBody = JSON.stringify({ operation: "public_catalog" });
const signature = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest("hex");

const request = () => new Request("https://bridge.example/api/loop/catalog", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-bridge-timestamp": timestamp,
    "x-bridge-signature": signature,
  },
  body: rawBody,
});

const base: PublicCatalogRow = {
  id: "loop-id",
  bridge_title_id: "bridge-id",
  slug: "jananam-1947-pranayam-thudarunnu-cb8c14",
  title: "Jananam 1947 Pranayam Thudarunnu",
  synopsis: "Verified synopsis",
  description: "Verified description",
  content_type: "FILM",
  language: "Malayalam",
  year: 2024,
  duration_minutes: 106,
  maturity_rating: null,
  director: "Abijith Asokan",
  is_original: false,
  original_badge: null,
  status: "PUBLISHED",
  listed: true,
  published: true,
  featured: true,
  access_tier: "TVOD",
  tvod_rental_price: 99,
  included_with_plan: true,
  poster_available: true,
  backdrop_available: true,
  trailer_available: true,
};

test("signed Loop catalog projection preserves verified director credit and public metadata", async () => {
  const response = await handleLoopCatalogRequest(request(), {
    secret,
    loadCatalog: async () => [base],
    nowMs,
  });
  assert.equal(response.status, 200);
  const payload = await response.json() as any;
  assert.equal(payload.success, true);
  assert.equal(payload.titles[0].director, "Abijith Asokan");
  assert.equal(payload.titles[0].description, "Verified description");
  assert.equal(payload.titles[0].slug, base.slug);
  assert.equal(payload.titles[0].language, "Malayalam");
  assert.equal(payload.titles[0].duration_minutes, 106);
  assert.equal(payload.titles[0].poster_available, true);
});

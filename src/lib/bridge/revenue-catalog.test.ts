import { test } from "node:test";
import assert from "node:assert/strict";
import { REVENUE_PRODUCTS, revenueProductsFor, revenueProductByCode } from "./revenue-catalog.ts";

test("every product is founder-to-confirm, no final price claimed", () => {
  for (const p of REVENUE_PRODUCTS) assert.equal(p.priceStatus, "founder_to_confirm");
});

test("audiences see only their products", () => {
  assert.ok(revenueProductsFor("creator").some((p) => p.code === "priority_review"));
  assert.ok(!revenueProductsFor("creator").some((p) => p.code === "buyer_access_plus"));
  assert.ok(revenueProductsFor("buyer").some((p) => p.code === "buyer_access_plus"));
  assert.ok(revenueProductsFor("investor").some((p) => p.code === "investor_access"));
  assert.ok(revenueProductsFor("studio").some((p) => p.code === "dit_ingest"));
});

test("codes unique and lookup works", () => {
  assert.equal(new Set(REVENUE_PRODUCTS.map((p) => p.code)).size, REVENUE_PRODUCTS.length);
  assert.equal(revenueProductByCode("storage_plan")?.enquiryType, "MEDIA_STORAGE");
  assert.equal(revenueProductByCode("nope"), undefined);
});

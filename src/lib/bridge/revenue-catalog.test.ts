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
  for (const audience of ["creator", "studio"] as const) {
    const codes = revenueProductsFor(audience).map((p) => p.code);
    assert.ok(codes.includes("storage_plan"), `${audience} sees cloud storage`);
    assert.ok(codes.includes("dit_ingest"), `${audience} sees DIT Agent`);
    assert.ok(codes.includes("post_production"), `${audience} sees post-production`);
    assert.ok(codes.includes("mastering_streaming_copy"), `${audience} sees mastering`);
  }
  assert.deepEqual(revenueProductByCode("post_production")?.stages?.slice(-2), ["QC", "Delivery"]);
});

test("codes unique and lookup works", () => {
  assert.equal(new Set(REVENUE_PRODUCTS.map((p) => p.code)).size, REVENUE_PRODUCTS.length);
  assert.equal(revenueProductByCode("storage_plan")?.enquiryType, "MEDIA_STORAGE");
  assert.equal(revenueProductByCode("nope"), undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REVENUE_PRODUCTS, revenueProductsFor, revenueProductByCode } from "./revenue-catalog.ts";

test("all customer media products remain quote-on-enquiry until approved rates exist", () => {
  for (const product of REVENUE_PRODUCTS) {
    assert.equal(product.priceStatus, "founder_to_confirm");
    assert.ok(product.serviceCodes.length > 0, product.code + " maps to service catalogue");
    assert.ok(product.unitLabel.length > 0, product.code + " declares its billing unit");
  }
});

test("only creators and studios can request media service quotes", () => {
  assert.ok(revenueProductsFor("creator").length > 0);
  assert.ok(revenueProductsFor("studio").length > 0);
  assert.deepEqual(revenueProductsFor("buyer"), []);
  assert.deepEqual(revenueProductsFor("investor"), []);
});

test("governance decisions, paid queue priority, featured placement and paid access are not products", () => {
  const codes = REVENUE_PRODUCTS.map((product) => product.code);
  for (const forbidden of ["priority_review", "featured_listing", "buyer_access_plus", "investor_access", "rights_verification", "chain_of_title_review"]) {
    assert.ok(!codes.includes(forbidden), forbidden + " must not be sold");
  }
  assert.ok(revenueProductByCode("rights_document_admin"));
});

test("bundle and service catalogue codes are unique and lookup works", () => {
  assert.equal(new Set(REVENUE_PRODUCTS.map((product) => product.code)).size, REVENUE_PRODUCTS.length);
  assert.ok(revenueProductByCode("ott_ready_bundle"));
  assert.equal(revenueProductByCode("not-a-product"), undefined);
});

test("every displayed service code exists in the canonical SQL service catalogue", () => {
  const migration = readFileSync(new URL("../../../supabase/migrations/20261006185556_bridge_commercial_engine_20261006230000.sql", import.meta.url), "utf8");
  const knownCodes = new Set([...migration.matchAll(/\\('([A-Z][A-Z0-9_]+)'/g)].map((match) => match[1]));
  for (const product of REVENUE_PRODUCTS) {
    for (const serviceCode of product.serviceCodes) {
      assert.ok(knownCodes.has(serviceCode), `${product.code} references unknown service code ${serviceCode}`);
    }
  }
});

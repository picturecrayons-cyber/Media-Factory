import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculateMinimumSellingPricePaise } from "./commercial-math.ts";
import { REVENUE_PRODUCTS, revenueProductsFor, revenueProductByCode } from "./revenue-catalog.ts";

test("no product claims a hardcoded public rate when the server rate is authoritative", () => {
  for (const p of REVENUE_PRODUCTS) assert.notEqual(p.priceStatus, "server_rate");
  assert.equal(revenueProductByCode("finished_film_submission")?.priceStatus, "free_submission");
  assert.equal(revenueProductByCode("finished_film_submission")?.freeSubmission, true);
  assert.equal(revenueProductByCode("buyer_access_plus")?.priceStatus, "review_required");
  assert.equal(revenueProductByCode("investor_access")?.priceStatus, "review_required");
  assert.equal(revenueProductByCode("storage_plan")?.priceStatus, "quote_on_enquiry");
});

test("audiences see only their products", () => {
  assert.ok(revenueProductsFor("creator").some((p) => p.code === "priority_review"));
  assert.ok(revenueProductsFor("creator").some((p) => p.code === "finished_film_submission"));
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

test("priority, QC, delivery and featured listing cannot bypass independent gates", () => {
  for (const code of ["priority_review", "qc_report", "delivery_package", "featured_listing", "finished_film_submission"]) {
    assert.equal(revenueProductByCode(code)?.independentReviewRequired, true, code);
  }
  assert.match(revenueProductByCode("priority_review")?.benefit ?? "", /never changes QC or Legal/i);
  assert.match(revenueProductByCode("featured_listing")?.benefit ?? "", /rights and publication gates/i);
});

test("codes are unique and lookup works", () => {
  assert.equal(new Set(REVENUE_PRODUCTS.map((p) => p.code)).size, REVENUE_PRODUCTS.length);
  assert.equal(revenueProductByCode("storage_plan")?.enquiryType, "MEDIA_STORAGE");
  assert.equal(revenueProductByCode("nope"), undefined);
});


test("every customer-facing price component exists in the canonical commercial service catalogue", () => {
  const migrationFiles = [
    new URL("../../../supabase/migrations/20261006185556_bridge_commercial_engine_20261006230000.sql", import.meta.url),
    new URL("../../../supabase/pending-migrations/20261222110000_bridge_revenue_catalogue_seed_20261222.sql", import.meta.url),
  ];
  const sql = migrationFiles.map((url) => readFileSync(url, "utf8")).join("\n");
  const seededCodes = new Set([...sql.matchAll(/\('([A-Z0-9_]+)'/g)].map((match) => match[1]));
  for (const product of REVENUE_PRODUCTS) {
    for (const serviceCode of product.serviceCodes ?? []) {
      assert.ok(seededCodes.has(serviceCode), `${product.code} maps to seeded service code ${serviceCode}`);
    }
  }
});

test("licensing and account access remain agreement/review based, not arbitrary access-fee products", () => {
  const buyerAccess = revenueProductByCode("buyer_access_plus");
  const investorAccess = revenueProductByCode("investor_access");
  const titleLicence = revenueProductByCode("title_licensing");
  assert.equal(buyerAccess?.priceStatus, "review_required");
  assert.equal(investorAccess?.priceStatus, "review_required");
  assert.deepEqual(buyerAccess?.serviceCodes ?? [], []);
  assert.deepEqual(investorAccess?.serviceCodes ?? [], []);
  assert.equal(titleLicence?.priceStatus, "quote_on_enquiry");
  assert.match(titleLicence?.benefit ?? "", /executed agreement/i);
});

test("cost-backed minimum selling-price formula rejects impossible target margins", () => {
  assert.equal(calculateMinimumSellingPricePaise(6000, 40), 10000);
  assert.equal(calculateMinimumSellingPricePaise(10000, 0), 10000);
  assert.equal(calculateMinimumSellingPricePaise(1, 33.333), 2);
  assert.throws(() => calculateMinimumSellingPricePaise(10000, 100), /below 100/);
  assert.throws(() => calculateMinimumSellingPricePaise(-1, 20), /cost basis/);
});


test("all customer-visible billable service rows are mapped or intentionally excluded", () => {
  const migrationFiles = [
    new URL("../../../supabase/migrations/20261006185556_bridge_commercial_engine_20261006230000.sql", import.meta.url),
    new URL("../../../supabase/pending-migrations/20261222110000_bridge_revenue_catalogue_seed_20261222.sql", import.meta.url),
  ];
  const migrations = migrationFiles.map((url) => readFileSync(url, "utf8"));
  const sql = migrations.join("\\n");
  const seededRows = [...sql.matchAll(
    /\('([A-Z0-9_]+)','([^']+)','([^']*)','[^']*','[^']*','(BILLABLE|PASS_THROUGH|INTERNAL|INCLUDED)','[^']+','[^']+',(true|false),/g,
  )];
  const allProductCodes = new Set(
    REVENUE_PRODUCTS.flatMap((product) => product.serviceCodes ?? []),
  );
  const intentionallyExcluded = new Set([
    "RIGHTS_VERIFY",
    "RIGHTS_COT",
    "RIGHTS_TERRITORY",
    "RIGHTS_WINDOW",
    "RIGHTS_EXCLUSIVITY",
    "RIGHTS_DOCS",
    "RIGHTS_REREVIEW",
    "COMM_SERVICE",
    "COMM_PACKAGING",
  ]);

  const customerSellableCodes = new Set(
    seededRows
      .filter((row) => row[5] === "true" && (row[4] === "BILLABLE" || row[4] === "PASS_THROUGH") && row[2] !== "COMMERCIAL")
      .map((row) => row[1]),
  );

  for (const code of customerSellableCodes) {
    assert.ok(allProductCodes.has(code) || intentionallyExcluded.has(code), `customer-visible service ${code} must be displayed or explicitly excluded`);
  }
  for (const code of intentionallyExcluded) {
    assert.ok(sql.includes(code), `${code} exclusion must be documented in the canonical migration`);
  }
  assert.match(migrations[1], /set customer_visible=false/i);
});

test("each service rate code is displayed only once across customer product groups", () => {
  const codes = REVENUE_PRODUCTS.flatMap((product) => product.serviceCodes ?? []);
  assert.equal(new Set(codes).size, codes.length, "a service code must not be repeated across bundles or product groups");
});

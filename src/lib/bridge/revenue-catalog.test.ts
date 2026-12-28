import { test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOMER_PRODUCTS, REVENUE_PRODUCTS, customerProductForService, customerServiceProductsFor, revenueProductsFor, revenueProductByCode } from "./revenue-catalog.ts";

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

test("five customer products map every revenue service exactly once", () => {
  assert.deepEqual(CUSTOMER_PRODUCTS.map((p) => p.name), ["Story / Concept", "Finished Film", "Media Services", "Buyers", "Investors"]);
  const mapped = CUSTOMER_PRODUCTS.flatMap((p) => p.serviceCodes);
  assert.equal(new Set(mapped).size, mapped.length);
  assert.deepEqual([...mapped].sort(), REVENUE_PRODUCTS.map((p) => p.code).sort());
  assert.equal(customerProductForService("qc_report")?.code, "media_services");
  assert.equal(customerProductForService("priority_review")?.code, "media_services");
  assert.equal(customerProductForService("featured_listing")?.code, "media_services");
  assert.equal(CUSTOMER_PRODUCTS.find((p) => p.code === "media_services")?.serviceCodes.length, 11);
  assert.equal(customerProductForService("buyer_access_plus")?.code, "buyers");
});


test("customer service quote lists exclude film submission, priority updates and featured promotion", () => {
  for (const audience of ["creator", "studio"] as const) {
    const codes = customerServiceProductsFor(audience).map((p) => p.code);
    assert.ok(!codes.includes("finished_film_submission"), "film submission remains a separate free workflow");
    assert.ok(!codes.includes("priority_review"), "priority updates are not for sale");
    assert.ok(!codes.includes("featured_listing"), "featured placement is not a general service quote");
    assert.ok(codes.includes("poster_artwork"), "artwork help remains available as a service add-on");
    assert.ok(codes.includes("qc_report"), "technical QC reports remain available without guaranteeing QC approval");
  }
});

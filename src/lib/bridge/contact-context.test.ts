import assert from "node:assert/strict";
import test from "node:test";
import { resolveContactContext } from "./contact-context.ts";

test("flagship service CTA keeps its scoped prefill", () => {
  const ctx = resolveContactContext({ service: "mastering" });
  assert.equal(ctx?.enquiryType, "MEDIA_SERVICES");
  assert.match(ctx?.message ?? "", /Mastering/);
});

test("catalogue product CTA scopes quote, buyer and investor correctly", () => {
  assert.equal(resolveContactContext({ product: "qc_report" })?.category, "PRODUCER");
  assert.equal(resolveContactContext({ product: "buyer_access_plus" })?.enquiryType, "BUYER_ACCESS");
  assert.match(resolveContactContext({ product: "investor_access" })?.message ?? "", /Investor access/);
  // Free / review-required items are never framed as a priced quote.
  assert.doesNotMatch(resolveContactContext({ product: "buyer_access_plus" })?.message ?? "", /quote request|reply with price/i);
  assert.doesNotMatch(resolveContactContext({ product: "finished_film_submission" })?.message ?? "", /quote request|reply with price/i);
  assert.match(resolveContactContext({ product: "qc_report" })?.message ?? "", /quote request/i);
});

test("film and audience CTAs carry context; junk fails closed", () => {
  const film = resolveContactContext({ film: "  Jananam 1947\n" });
  assert.equal(film?.enquiryType, "FILM_LICENSING");
  assert.match(film?.message ?? "", /Jananam 1947/);
  assert.equal(resolveContactContext({ audience: "investor" })?.label, "Investor access");
  assert.equal(resolveContactContext({ audience: "studio" })?.category, "STUDIO");
  assert.equal(resolveContactContext({ audience: "buyer" })?.enquiryType, "BUYER_ACCESS");
  assert.equal(resolveContactContext({ product: "nope", audience: "admin" }), undefined);
  assert.equal(resolveContactContext({}), undefined);
});

test("partner channels scope honestly with no invented rates or guarantees", () => {
  const partner = resolveContactContext({ audience: "partner" });
  assert.equal(partner?.enquiryType, "DISTRIBUTION_PARTNERSHIP");
  assert.match(partner?.message ?? "", /terms in writing/);
  assert.match(partner?.message ?? "", /does not guarantee/);
  const sponsor = resolveContactContext({ audience: "sponsor" });
  assert.equal(sponsor?.label, "Brand / sponsor partnership");
  assert.match(sponsor?.message ?? "", /does not buy QC, Legal, rights or publication/);
  const territory = resolveContactContext({ audience: "territory" });
  assert.equal(territory?.category, "DISTRIBUTOR");
  assert.match(territory?.message ?? "", /terms in writing/);
  for (const ctx of [partner, sponsor, territory]) {
    assert.doesNotMatch(ctx?.message ?? "", /\d+\s*%|₹|guaranteed earnings|quote request|reply with price/i);
  }
});

test("service catalogue requests preserve their structured product code", () => {
  const qc = resolveContactContext({ product: "qc_report" });
  assert.equal(qc?.productCode, "qc_report");
  assert.equal(qc?.label, "Technical QC report");
  const storage = resolveContactContext({ product: "storage_plan" });
  assert.equal(storage?.productCode, "storage_plan");
  assert.equal(storage?.enquiryType, "MEDIA_STORAGE");
  assert.equal(resolveContactContext({ product: "unknown-product" })?.productCode, undefined);
});

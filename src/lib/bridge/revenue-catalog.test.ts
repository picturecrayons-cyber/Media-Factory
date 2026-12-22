import { test } from "node:test";
import assert from "node:assert/strict";
import { REVENUE_PRODUCTS, revenueProductsFor, revenueProductByCode } from "./revenue-catalog.ts";

test("every product remains quote-only until evidenced rates and tax are approved", () => {
  for (const p of REVENUE_PRODUCTS) {
    assert.equal(p.priceStatus, "founder_to_confirm");
    assert.ok(p.quoteUnit.length > 0);
  }
});

test("creator and studio see the operational services and bundles", () => {
  for (const audience of ["creator", "studio"] as const) {
    const codes = revenueProductsFor(audience).map((p) => p.code);
    for (const code of [
      "upload_ingest", "metadata_preparation", "poster_artwork", "cloud_storage",
      "primary_recovery_backup", "dit_agent", "video_audio_mastering", "ott_imf_packaging",
      "transcoding", "technical_qc", "technical_re_qc", "subtitles", "dubbing",
      "post_production", "media_delivery", "rights_document_admin", "title_licensing",
      "bundle_production_data", "bundle_ott_ready", "bundle_localization",
      "bundle_film_preparation", "bundle_long_term_archive",
    ]) assert.ok(codes.includes(code), `${audience} sees ${code}`);
  }
});

test("paid queue-jumping, paid featured placement and account-access fees are absent", () => {
  const forbidden = ["priority_review", "featured_listing", "buyer_access_plus", "investor_access"];
  for (const code of forbidden) assert.equal(revenueProductByCode(code), undefined);
  assert.ok(!revenueProductsFor("investor").length);
  assert.deepEqual(revenueProductsFor("buyer").map((p) => p.code), ["buyer_deal_room_support"]);
});

test("codes unique and quote routing remains scoped", () => {
  assert.equal(new Set(REVENUE_PRODUCTS.map((p) => p.code)).size, REVENUE_PRODUCTS.length);
  assert.equal(revenueProductByCode("cloud_storage")?.enquiryType, "MEDIA_STORAGE");
  assert.equal(revenueProductByCode("title_licensing")?.enquiryType, "FILM_LICENSING");
  assert.equal(revenueProductByCode("nope"), undefined);
});

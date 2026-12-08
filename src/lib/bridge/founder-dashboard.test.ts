import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("Founder business overview is authenticated and explicitly permission-gated", () => {
  const source = readFileSync(new URL("./founder-dashboard.ts", import.meta.url), "utf8");
  assert.match(source, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(source, /requireVerifiedActor\(context\.userId\)/);
  assert.match(source, /assertPermission\(actor, "business\.read"\)/);
  assert.doesNotMatch(source, /context\.data|data\.userId/);
});

test("Founder overview uses actual Production operational ledgers, not title asking fees", () => {
  const source = readFileSync(new URL("./founder-dashboard.ts", import.meta.url), "utf8");
  for (const table of ["bridge_profiles", "bridge_organizations", "bridge_titles", "bridge_rights_grants", "bridge_legal_cases", "bridge_legal_evidence_reviews", "bridge_qc_cases", "bridge_payments", "bridge_title_settlements", "loop_payment_events", "bridge_service_orders", "bridge_delivery_jobs", "bridge_deals", "bridge_outlet_deals", "bridge_buyer_prospects", "bridge_loop_publications", "loop_user_tvod_entitlements", "bridge_story_concept_submissions", "bridge_audit_logs"]) {
    assert.match(source, new RegExp(table));
  }
  assert.match(source, /sum\(amount_paise\)/);
  assert.match(source, /sum\(revenue_received_paise\)/);
  assert.doesNotMatch(source, /loop_tvod_orders/);
  assert.match(source, /failedReviews: qcFailedReviews/);
  assert.match(source, /qcByStatus\.ACTION_REQUIRED/);
  assert.doesNotMatch(source, /licensing_fee_paise/);
  assert.doesNotMatch(source, /bridge_creator_documents/);
});

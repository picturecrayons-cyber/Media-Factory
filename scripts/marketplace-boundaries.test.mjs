import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const marketplace = read("../src/lib/bridge/marketplace.ts");
const coreMigration = read("../supabase/migrations/20261214170000_bridge_creator_buyer_marketplace.sql");
const investorMigration = read("../supabase/migrations/20261214190000_bridge_investor_project_interests.sql");
const shell = read("../src/components/bridge/shell.tsx");

test("Creator listings remain separate from the canonical title submission workflow", () => {
  assert.match(marketplace, /owner_user_id = \$\{actor\.userId\}/);
  assert.match(marketplace, /requireCreator\(actor\.accountType\)/);
  assert.match(marketplace, /bridge_organization_memberships/);
  assert.match(shell, /creator-marketplace/);
  assert.match(marketplace, /quoted_value_inr/);
  assert.match(read("../src/routes/creator-marketplace.tsx"), /href="\/submit-film"/);
});

test("Buyer discovery and enquiries expose approved listings only", () => {
  assert.match(marketplace, /requireBuyer\(actor\.accountType\)/);
  assert.match(marketplace, /where l\.listing_status = 'APPROVED'/);
  assert.match(marketplace, /Only approved Marketplace listings can receive enquiries/);
  assert.match(read("../src/routes/buyer-marketplace.tsx"), /buyer-marketplace-enquiries/);
});

test("Film listing moderation requires independently accepted chain-of-title and agreement evidence", () => {
  assert.match(marketplace, /OWNERSHIP_CHAIN_OF_TITLE/);
  assert.match(marketplace, /ACCEPTED_AS_EVIDENCE/);
  assert.match(marketplace, /lr.organization_id is null/);
  assert.match(marketplace, /lr.internal_role='legal_reviewer'/);
  assert.match(marketplace, /newer.reviewed_at/);
  assert.match(marketplace, /FINISHED_FILM_AGREEMENT/);
  assert.match(marketplace, /d.owner_user_id=t.owner_user_id/);
  assert.match(marketplace, /LICENSING_READY/);
  assert.match(marketplace, /g.status='VALID'/);
});

test("Investor interest is non-binding and cannot create investment or ownership records", () => {
  assert.match(marketplace, /listApprovedInvestorProjects/);
  assert.match(marketplace, /submitInvestorProjectInterest/);
  assert.match(marketplace, /investmentMappingCreated: false/);
  assert.match(investorMigration, /Non-binding investor expressions of interest/);
  assert.doesNotMatch(investorMigration, /invested_amount|participation_percent|payment_id|ownership_percent/i);
  assert.match(read("../src/routes/investor-marketplace.tsx"), /non-binding expression of interest/i);
});

test("Marketplace tables are server-only with RLS enabled and browser grants revoked", () => {
  for (const table of [
    "bridge_creator_film_listings",
    "idx_creator_film_listings_one_offer_per_title",
    "bridge_creator_service_listings",
    "bridge_marketplace_enquiries",
    "bridge_marketplace_quotations",
    "bridge_marketplace_deal_events",
  ]) assert.ok(coreMigration.includes(table), `missing table: ${table}`);
  assert.match(coreMigration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(coreMigration, /REVOKE ALL ON TABLE public\.%I FROM public, anon, authenticated/);
  assert.match(coreMigration, /TO service_role/);
  assert.match(coreMigration, /Marketplace Deal Room events are append-only/);
  assert.match(coreMigration, /REVOKE UPDATE, DELETE ON TABLE public[.]bridge_marketplace_deal_events FROM service_role/);
  assert.match(investorMigration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(investorMigration, /REVOKE ALL ON TABLE public\.bridge_investor_project_interests FROM public, anon, authenticated/);
  assert.match(investorMigration, /TO service_role/);
});

test("quotation response is negotiation only and does not issue license or payment", () => {
  assert.match(marketplace, /respondToMarketplaceQuotation/);
  assert.match(marketplace, /licenseCreated: *false/);
  assert.match(marketplace, /paymentCreated: *false/);
  assert.match(marketplace, /no license, buyer title access, or payment was created/);
});

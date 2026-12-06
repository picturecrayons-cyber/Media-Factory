import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const baseMigration = readFileSync(new URL("../supabase/migrations/20261205121000_bridge_commercial_opportunity_network.sql", import.meta.url), "utf8");
const extensionMigration = readFileSync(new URL("../supabase/migrations/20261205140000_bridge_opportunity_negotiation_agreements.sql", import.meta.url), "utf8");
const participantApi = readFileSync(new URL("../src/lib/bridge/opportunity-network.ts", import.meta.url), "utf8");
const negotiationApi = readFileSync(new URL("../src/lib/bridge/opportunity-negotiation.ts", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/components/bridge/opportunity-network.tsx", import.meta.url), "utf8");
const ownerWorkspace = readFileSync(new URL("../src/components/bridge/opportunity-owner-workspace.tsx", import.meta.url), "utf8");
const adminWorkspace = readFileSync(new URL("../src/components/bridge/opportunity-admin-desk.tsx", import.meta.url), "utf8");
const legalWorkspace = readFileSync(new URL("../src/components/bridge/opportunity-legal-review-desk.tsx", import.meta.url), "utf8");

test("opportunity network remains additive and server-only", () => {
  assert.match(baseMigration, /bridge_commercial_opportunities/);
  assert.match(baseMigration, /bridge_opportunity_participants/);
  assert.match(baseMigration, /bridge_opportunity_enquiries/);
  assert.match(baseMigration, /bridge_opportunity_offers/);
  assert.match(baseMigration, /bridge_opportunity_agreements/);
  assert.match(baseMigration, /execute format\('alter table public\.%I enable row level security', table_name\)/i);
  assert.match(baseMigration, /execute format\('revoke all on table public\.%I from public, anon, authenticated', table_name\)/i);
  assert.doesNotMatch(baseMigration, /grant .* to authenticated/i);
});

test("commercial actions re-check canonical publication and curation gates", () => {
  assert.match(participantApi, /source\.status !== "LIVE_FOR_BUYERS"/);
  assert.match(participantApi, /INTRODUCED_TO_BUYERS/);
  assert.match(negotiationApi, /Independent Legal rights-clearance evidence is required before Story \/ Concept publication/);
  assert.match(negotiationApi, /op\.owner_user_id !== op\.title_owner_user_id/);
});

test("buyer and investor actions are individually scoped and revocable", () => {
  assert.match(negotiationApi, /p\.participant_user_id=\$\{actor\.userId\}/);
  assert.match(participantApi, /p\.participant_class=\$\{kind\}/);
  assert.match(negotiationApi, /revokeOpportunityParticipant/);
  assert.match(negotiationApi, /grant_status='REVOKED'/);
  assert.match(negotiationApi, /participant_user_id=\$\{actor\.userId\}/);
  assert.match(negotiationApi, /Only the counterparty may respond to this offer/);
});

test("counteroffers, independent Legal review and signatory evidence are recorded", () => {
  assert.match(extensionMigration, /parent_offer_id/);
  assert.match(extensionMigration, /bridge_opportunity_agreement_legal_reviews/);
  assert.match(extensionMigration, /bridge_opportunity_agreement_signatories/);
  assert.match(extensionMigration, /bridge_opportunity_source_clearance_reviews/);
  assert.match(extensionMigration, /enable row level security/);
  assert.match(extensionMigration, /evidence_sha256/);
  assert.match(extensionMigration, /signature_sha256/);
  assert.match(extensionMigration, /bridge_opportunity_offers_parent_thread_fk/);
  assert.match(extensionMigration, /bridge_opportunity_agreements_enquiry_participant_fk/);
  assert.match(extensionMigration, /enable row level security/);
  assert.match(negotiationApi, /submitOpportunityCounteroffer/);
  assert.match(negotiationApi, /reviewOpportunityAgreementLegal/);
  assert.match(negotiationApi, /recordOpportunitySignature/);
  assert.match(negotiationApi, /agreementExecuted: false/);
  assert.match(negotiationApi, /actor\.internalRole !== "legal_reviewer"/);
  assert.match(negotiationApi, /verifyObjectSha256/);
});

test("Buyer and Investor workspace warns that access does not grant rights", () => {
  assert.match(workspace, /audience === "BUYER"/);
  assert.match(workspace, /Investor network/);
  assert.match(workspace, /Enquiries and negotiation history remain private/);
  assert.match(workspace, /Access does not grant title ownership, rights, playback, delivery, or Loop publication/);
  assert.match(ownerWorkspace, /Incoming buyer \/ investor enquiries/);
  assert.match(ownerWorkspace, /Create an opportunity draft/);
  assert.match(adminWorkspace, /Publish to Buyers/);
  assert.match(adminWorkspace, /Grant access/);
  assert.match(legalWorkspace, /Approve Legal/);
  assert.match(legalWorkspace, /Super Admin cannot bypass this decision/);
});

test("Super Admin cannot replace independent Legal review", () => {
  assert.match(negotiationApi, /if \(actor\.internalRole !== "legal_reviewer"\)/);
  assert.match(negotiationApi, /requireLegalReviewer\(actor\)/);
  assert.match(negotiationApi, /reviewOpportunitySourceClearance/);
});

test("Studio owner/admin can publish only opportunities created under their active organization membership", () => {
  assert.match(participantApi, /membership_role in \\('owner','admin'\\)/);
  assert.match(negotiationApi, /Opportunity creator is not an authorized owner\\/admin of the canonical title organization/);
  assert.match(negotiationApi, /m\\.organization_id=\\$\\{op\\.owner_organization_id\\}/);
  assert.match(negotiationApi, /m\\.user_id=\\$\\{op\\.owner_user_id\\}/);
});

test("Buyer and Investor eligibility are independent and rechecked on publication and discovery", () => {
  assert.match(extensionMigration, /bridge_opportunity_investor_eligibility_reviews/);
  assert.match(extensionMigration, /bridge_commercial_opportunity_is_eligible/);
  assert.match(extensionMigration, /bridge_title_buyer_visibility/);
  assert.match(negotiationApi, /assertBuyerPublishable/);
  assert.match(negotiationApi, /bridge_commercial_opportunity_is_eligible\\(o\\.id, \\$\\{participantClass\\}\\)/);
  assert.match(negotiationApi, /reviewOpportunityInvestorEligibility/);
  assert.match(legalWorkspace, /Independent Investor eligibility/);
  assert.match(legalWorkspace, /reviewOpportunityInvestorEligibility/);
});

test("cross-row relations prevent mixing opportunities, enquiries, participants and offers", () => {
  assert.match(extensionMigration, /bridge_opportunity_enquiries_participant_opportunity_fk/);
  assert.match(extensionMigration, /bridge_opportunity_offers_enquiry_participant_fk/);
  assert.match(extensionMigration, /bridge_opportunity_agreements_enquiry_participant_fk/);
  assert.match(extensionMigration, /bridge_opportunity_events_enquiry_opportunity_fk/);
  assert.match(extensionMigration, /bridge_opportunity_agreement_signatories_participant_match_fk/);
});

test("offer version allocation is serialized and protected by a unique thread version", () => {
  assert.match(baseMigration, /unique \(enquiry_id, version\)/);
  assert.match(extensionMigration, /bridge_opportunity_offers_parent_thread_fk/);
  assert.match(participantApi, /select coalesce\\(max\\(version\\),0\\)\\+1 as next_version from bridge_opportunity_offers where enquiry_id=\\$\\{enquiry\\.id\\}/);
  assert.match(participantApi, /for update of e,p,o/);
  assert.match(negotiationApi, /select coalesce\\(max\\(version\\),0\\)\\+1 as next_version from bridge_opportunity_offers where enquiry_id=\\$\\{data\\.enquiryId\\}/);
  assert.match(negotiationApi, /where e\\.id=\\$\\{data\\.enquiryId\\} and p\\.grant_status='ACTIVE'/);
});

test("revocation and expiry block participant commercial actions and signatory execution", () => {
  assert.match(negotiationApi, /grant_status='REVOKED'/);
  assert.match(participantApi, /p\\.grant_status='ACTIVE'/);
  assert.match(negotiationApi, /p\\.grant_status='ACTIVE'/);
  assert.match(negotiationApi, /p\\.expires_at is null or p\\.expires_at>now\\(\\)/);
  assert.match(negotiationApi, /participant_grant_status !== "ACTIVE"/);
});

test("Studio owners and admins can negotiate only within their own active organization", () => {
  assert.match(negotiationApi, /hasOpportunityOwnerScope/);
  assert.match(negotiationApi, /membership_role in \\('owner','admin'\\)/);
  assert.match(negotiationApi, /Owner, Studio owner\\/admin or Super Admin permission required/);
});

test("migration supplies the referenced composite uniqueness before creating cross-row foreign keys", () => {
  assert.match(extensionMigration, /bridge_opportunity_enquiries_id_opportunity_participant_uq unique\\(id,opportunity_id,participant_id\\)/);
  assert.ok(extensionMigration.indexOf("bridge_opportunity_enquiries_id_opportunity_participant_uq") <
    extensionMigration.indexOf("bridge_opportunity_offers_enquiry_participant_fk"));
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const baseMigration = readFileSync(new URL("../supabase/migrations/20261205121000_bridge_commercial_opportunity_network.sql", import.meta.url), "utf8");
const extensionMigration = readFileSync(new URL("../supabase/migrations/20261205140000_bridge_opportunity_negotiation_agreements.sql", import.meta.url), "utf8");
const participantApi = readFileSync(new URL("../src/lib/bridge/opportunity-network.ts", import.meta.url), "utf8");
const negotiationApi = readFileSync(new URL("../src/lib/bridge/opportunity-negotiation.ts", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/components/bridge/opportunity-network.tsx", import.meta.url), "utf8");

test("opportunity network remains additive and server-only", () => {
  assert.match(baseMigration, /bridge_commercial_opportunities/);
  assert.match(baseMigration, /bridge_opportunity_participants/);
  assert.match(baseMigration, /bridge_opportunity_enquiries/);
  assert.match(baseMigration, /bridge_opportunity_offers/);
  assert.match(baseMigration, /bridge_opportunity_agreements/);
  assert.match(baseMigration, /alter table public\.%I enable row level security/);
  assert.match(baseMigration, /revoke all on table public\.%I from public, anon, authenticated/);
  assert.doesNotMatch(baseMigration, /grant .* to authenticated/i);
});

test("commercial actions re-check canonical publication and curation gates", () => {
  assert.match(participantApi, /source\.status !== "LIVE_FOR_BUYERS"/);
  assert.match(participantApi, /INTRODUCED_TO_BUYERS/);
  assert.match(negotiationApi, /Story \/ Concept curation, rights declaration, Legal, editorial and fee gates must pass/);
  assert.match(negotiationApi, /op\.owner_user_id !== op\.title_owner_user_id/);
});

test("buyer and investor actions are individually scoped and revocable", () => {
  assert.match(participantApi, /p\.participant_user_id = \$\{actor\.userId\}/);
  assert.match(participantApi, /p\.participant_class = \$\{kind\}/);
  assert.match(negotiationApi, /revokeOpportunityParticipant/);
  assert.match(negotiationApi, /grant_status='REVOKED'/);
  assert.match(negotiationApi, /participant_user_id=\$\{actor\.userId\}/);
  assert.match(negotiationApi, /Only the counterparty may respond to this offer/);
});

test("counteroffers, independent Legal review and signatory evidence are recorded", () => {
  assert.match(extensionMigration, /parent_offer_id/);
  assert.match(extensionMigration, /bridge_opportunity_agreement_legal_reviews/);
  assert.match(extensionMigration, /bridge_opportunity_agreement_signatories/);
  assert.match(negotiationApi, /submitOpportunityCounteroffer/);
  assert.match(negotiationApi, /reviewOpportunityAgreementLegal/);
  assert.match(negotiationApi, /recordOpportunitySignature/);
  assert.match(negotiationApi, /agreementExecuted: false/);
});

test("Buyer and Investor workspace warns that access does not grant rights", () => {
  assert.match(workspace, /audience === "BUYER"/);
  assert.match(workspace, /audience === "INVESTOR"/);
  assert.match(workspace, /Enquiries and negotiation history remain private/);
  assert.match(workspace, /Access does not grant title ownership, rights, playback, delivery, or Loop publication/);
});

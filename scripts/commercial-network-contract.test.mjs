import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261205200000_bridge_multi_buyer_investor_network.sql", import.meta.url), "utf8");
const service = readFileSync(new URL("../src/lib/bridge/commercial-network.ts", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/components/bridge/commercial-opportunities.tsx", import.meta.url), "utf8");

test("commercial network schema is additive and references canonical film/concept records", () => {
  assert.match(migration, /bridge_commercial_opportunities/);
  assert.match(migration, /references public\.bridge_titles\(id\)/);
  assert.match(migration, /references public\.bridge_story_concept_submissions\(id\)/);
  assert.match(migration, /opportunity_type='FINISHED_FILM'/);
  assert.match(migration, /opportunity_type='STORY_CONCEPT'/);
  assert.match(migration, /create unique index if not exists bridge_commercial_opportunity_title_uq/);
  assert.match(migration, /create unique index if not exists bridge_commercial_opportunity_concept_uq/);
});

test("all network tables enable RLS and clients receive no direct write privileges", () => {
  assert.match(migration, /alter table public\.%I enable row level security/);
  assert.match(migration, /revoke all on table public\.%I from anon, authenticated/);
  assert.match(migration, /grant select on table public\.%I to authenticated/);
  assert.doesNotMatch(migration, /grant (insert|update|delete|all) on table public\.bridge_commercial_/i);
  assert.match(migration, /bridge_commercial_can_read_offer/);
  assert.match(migration, /counterparty_participant_id/);
  assert.match(migration, /bridge_commercial_legal_reviews_read/);
});

test("server actions enforce verified roles, participant expiry and independent Legal review", () => {
  assert.match(service, /requireVerifiedActor/);
  assert.match(service, /requireInternalCommercialOperator/);
  assert.match(service, /access_status='ACTIVE'/);
  assert.match(service, /expires_at>now\(\)/);
  assert.match(service, /Only the opportunity owner may respond to a participant offer/);
  assert.match(service, /Only the invited counterparty/);
  assert.match(service, /Independent Legal review is required/);
  assert.match(service, /actor\.userId === row\.owner_user_id/);
  assert.match(service, /Final execution requires independent verification/);
});

test("Buyer and Investor workspaces show only individually authorized opportunities", () => {
  assert.match(service, /where p\.user_id=\$\{actor\.userId\}/);
  assert.match(service, /p\.participant_type=\$\{actor\.accountType\.toUpperCase\(\)\}/);
  assert.match(workspace, /Only opportunities individually invited to this account are shown/);
  assert.match(workspace, /Access does not grant title ownership, distribution rights, playback or delivery/);
  assert.match(workspace, /Accept invitation/);
  assert.match(workspace, /Submit enquiry/);
  assert.match(workspace, /Submit initial offer/);
});

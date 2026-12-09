import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Buyer Network classification remains Admin-only and separate from access grants", async () => {
  const source = await readFile(new URL("./buyer-network.ts", import.meta.url), "utf8");
  assert.match(source, /canAccessAdminWorkstations/);
  assert.match(source, /requireVerifiedActor/);
  assert.match(source, /listBuyerClassificationCatalogs/);
  assert.match(source, /saveBuyerProspectClassification/);
  assert.match(source, /buyer_prospect_type_assignments/);
  assert.match(source, /buyer_prospect_class_assignments/);
  assert.match(source, /verificationEvidenceUrl/);
  assert.match(source, /A verification evidence URL is required/);
  assert.doesNotMatch(source, /insert into bridge_buyer_title_access/i);
  assert.doesNotMatch(source, /insert into bridge_deals/i);
  assert.doesNotMatch(source, /insert into bridge_profiles/i);
});

test("Buyer Type and Class controls use the private catalogues", async () => {
  const component = await readFile(new URL("../../components/bridge/buyer-network-desk.tsx", import.meta.url), "utf8");
  assert.match(component, /listBuyerClassificationCatalogs/);
  assert.match(component, /Primary Buyer Type/);
  assert.match(component, /Buyer Class/);
  assert.match(component, /Save Buyer Type \/ Class/);
});

test("Buyer Network migration keeps browser roles denied and adds no synthetic prospects", async () => {
  const migration = await readFile(new URL("../../../supabase/migrations/20261209092704_bridge_buyer_network_testing_schema.sql", import.meta.url), "utf8");
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.bridge_buyer_prospects from anon,authenticated/i);
  assert.match(migration, /revoke all on bridge_private\.buyer_type_catalog from anon,authenticated/i);
  assert.match(migration, /buyer_prospect_one_primary_type_idx/);
  assert.match(migration, /buyer_prospect_one_primary_class_idx/);
  assert.doesNotMatch(migration, /insert into public\.bridge_buyer_prospects/i);
});

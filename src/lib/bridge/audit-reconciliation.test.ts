import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  auditActorLabel,
  auditCompleteness,
  auditTitleLabel,
  grantCoversTitleLanguage,
  isReleaseCriticalAction,
  requireDecisionReason,
} from "./audit-reconciliation.ts";

const workstations = readFileSync(new URL("./admin-workstations.ts", import.meta.url), "utf8");
const auditUi = readFileSync(new URL("../../routes/admin/workstations.tsx", import.meta.url), "utf8");

test("release-critical actions are recognised, routine ones are not", () => {
  assert.ok(isReleaseCriticalAction("rights.approve"));
  assert.ok(isReleaseCriticalAction("buyer_gate.ott.pass"));
  assert.ok(isReleaseCriticalAction("distribution.authorize_loop"));
  assert.ok(isReleaseCriticalAction("workflow.legal.approve"));
  assert.ok(isReleaseCriticalAction("license.digital_approved"));
  assert.ok(!isReleaseCriticalAction("asset.download_signed"));
});

test("decision reason is mandatory for release-critical clicks", () => {
  assert.throws(() => requireDecisionReason(undefined, "approve rights"), /decision reason/);
  assert.throws(() => requireDecisionReason("ok", "approve rights"), /decision reason/);
  assert.equal(requireDecisionReason("  chain verified  ", "approve rights"), "chain verified");
});

test("legacy audit rows without actor/reason/evidence are flagged, not trusted", () => {
  const legacy = { action: "rights.approve", entity_id: "f15e0a53", actor_user_id: "dd370bf2", metadata: { from: "RIGHTS_REVIEW", to: "LICENSING_READY", notes: null } };
  assert.deepEqual(auditCompleteness(legacy), ["actor identity", "decision reason", "evidence reference", "title mapping"]);
  const complete = {
    action: "buyer_gate.delivery.pass",
    entity_id: "cb8c141d",
    actor_name: "StreamvistaOPC PVT LTD",
    actor_role: "super_admin",
    title_name: "Jananam 1947 Pranayam Thudarunnu",
    title_language: "Malayalam",
    metadata: JSON.stringify({ reason: "delivery package verified", evidence_refs: ["gate:DELIVERY"] }),
  };
  assert.deepEqual(auditCompleteness(complete), []);
  assert.deepEqual(auditCompleteness({ action: "license.digital_approved", actor_name: "Owner", title_name: "Jananam", metadata: { note: "owner accepted licence", grantId: "g1" } }), []);
  assert.match(auditActorLabel(complete), /StreamvistaOPC PVT LTD \(super_admin\)/);
  assert.match(auditTitleLabel(complete), /Jananam.*Malayalam/);
});

test("a grant in another language never clears the title", () => {
  assert.ok(grantCoversTitleLanguage(["Malayalam"], "Malayalam"));
  assert.ok(!grantCoversTitleLanguage(["Malayalam"], "Telugu"));
  assert.ok(!grantCoversTitleLanguage([], "Telugu"));
  assert.ok(grantCoversTitleLanguage('["Telugu"]', "telugu"));
  assert.ok(grantCoversTitleLanguage(["ALL"], "Telugu"));
  assert.ok(grantCoversTitleLanguage(["*"], "Malayalam"));
});

test("server records actor, title mapping, reason and evidence on critical actions", () => {
  assert.match(workstations, /auditActorMetadata\(actor\)/);
  assert.match(workstations, /auditTitleMetadata\(title\)/);
  assert.match(workstations, /requireDecisionReason\(data\.notes, "approve rights"\)/);
  assert.match(workstations, /grantCoversTitleLanguage/);
  assert.match(workstations, /evidence_refs/);
  assert.match(workstations, /left join bridge_profiles/);
});

test("audit desk shows human actor, title and missing-evidence flags", () => {
  assert.match(auditUi, /auditActorLabel/);
  assert.match(auditUi, /auditCompleteness/);
  assert.match(auditUi, /evidence not recorded/);
});

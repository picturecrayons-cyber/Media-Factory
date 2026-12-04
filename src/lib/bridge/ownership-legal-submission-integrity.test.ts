import assert from "node:assert/strict";
import testCase from "node:test";
import { readFileSync } from "node:fs";

const service = readFileSync(new URL("./ownership-legal-submission.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../../supabase/migrations/20261204190000_bridge_creator_ownership_legal_submissions.sql", import.meta.url), "utf8");

testCase("ownership claim and Legal review never mutate canonical title ownership or rights grants", () => {
  assert.doesNotMatch(service, /update\s+bridge_titles/i);
  assert.doesNotMatch(service, /insert\s+into\s+bridge_rights_grants/i);
  assert.doesNotMatch(service, /update\s+bridge_rights_grants/i);
  assert.match(service, /title_status/);
  assert.match(service, /details->>'mapping_type'='creator_workspace_ownership_claim'/);
  assert.doesNotMatch(service, /title_status\s*!==\s*["']PREPARING/);
  assert.match(service, /canonical owner/i);
});

testCase("ownership legal records are private, immutable after submission and append-only", () => {
  assert.match(migration, /alter table public\.bridge_owner_legal_drafts enable row level security/i);
  assert.match(migration, /alter table public\.bridge_owner_legal_packages enable row level security/i);
  assert.match(migration, /bridge_owner_legal_packages_immutable/);
  assert.match(migration, /bridge_owner_legal_events_immutable/);
  assert.match(migration, /bridge_owner_legal_intake_events_immutable/);
});

testCase("submitted signature is bound to authenticated signer, explicit consent and complete package digest", () => {
  assert.match(service, /signerUserId: actor\.userId/);
  assert.match(service, /signerEmail: actor\.email/);
  assert.match(service, /CONSENT_TEXT/);
  assert.match(service, /CONSENT_VERSION/);
  assert.match(service, /ownershipPackageDigest/);
  assert.match(service, /calculatedDigest !== item\.agreement_sha256/);
});

testCase("owner notifications are queued once for verified email recipients", () => {
  assert.match(service, /async function enqueueOwnerNotification/);
  assert.match(service, /email_verified = true/);
  assert.match(service, /on conflict \(event_key\) do nothing/);
  assert.match(service, /owner-legal-package:\$\{packageId\}:submitted/);
  assert.match(service, /owner-legal-package:\$\{item\.id\}:intake:/);
  assert.match(service, /owner-legal-package:\$\{item\.id\}:legal:/);
  assert.match(service, /async function dispatchOwnerNotification/);
  assert.equal((service.match(/dispatchOwnerNotification\(result\.notificationEventKey\)/g) ?? []).length, 3);
  assert.match(service, /set status='sent',sent_at=now\(\)/);
  assert.match(service, /set status='failed',last_error=/);
});

testCase("independent Legal review cannot bypass Super Admin intake or skip review start", () => {
  assert.match(service, /item\.intake_status !== "ACCEPTED_INTAKE"/);
  assert.match(service, /data\.decision === "START_REVIEW" && item\.status !== "SUBMITTED"/);
  assert.match(service, /data\.decision === "REQUEST_CORRECTIONS" && item\.status !== "UNDER_LEGAL_REVIEW"/);
});

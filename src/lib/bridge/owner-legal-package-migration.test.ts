import assert from "node:assert/strict";
import testCase from "node:test";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../../supabase/migrations/20261204190000_bridge_owner_legal_review_packages.sql", import.meta.url), "utf8");
const service = readFileSync(new URL("./owner-legal-package.ts", import.meta.url), "utf8");

testCase("legal package and decision records are private and immutable", () => {
  for (const table of ["bridge_owner_legal_drafts","bridge_owner_legal_packages","bridge_owner_legal_events"]) {
    assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`));
    assert.match(migration, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`));
  }
  assert.match(migration, /bridge_owner_legal_packages_immutable/);
  assert.match(migration, /bridge_owner_legal_events_immutable/);
});

testCase("claim and Legal review service never update canonical title ownership or rights grants", () => {
  assert.doesNotMatch(service, /update\\s+bridge_titles/i);
  assert.doesNotMatch(service, /insert\\s+into\\s+bridge_rights_grants/i);
  assert.doesNotMatch(service, /update\\s+bridge_rights_grants/i);
  assert.match(service, /statusAtSubmission/);
  assert.match(service, /package_sha256/);
});

testCase("signature audit binds authenticated signer, consent version, timestamp and package digest", () => {
  assert.match(service, /signerUserId: actor\\.userId/);
  assert.match(service, /consentVersion/);
  assert.match(service, /signedAt/);
  assert.match(service, /createHash\("sha256"\)/);
  assert.match(service, /calculatedDigest !== pkg\\.package_sha256/);
});

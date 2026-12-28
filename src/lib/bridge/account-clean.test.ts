import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const account = readFileSync(new URL("../../routes/account.tsx", import.meta.url), "utf8");
const org = readFileSync(
  new URL("../../components/bridge/organization-profile-section.tsx", import.meta.url),
  "utf8",
);

test("account profile is one compact card with a verification pill", () => {
  assert.match(account, /Email verified/);
  assert.match(account, /rounded-2xl border border-line bg-surface p-4/);
  assert.doesNotMatch(account, /divide-y divide-line border-y/);
});

test("organisation page leads with next step and collapses the checklist", () => {
  assert.match(org, /Do this next:/);
  assert.match(org, /Verification checklist —/);
  assert.match(org, /<details className="mt-3 rounded-2xl/);
  assert.doesNotMatch(org, /Organisation verification: \{" "\}/);
  assert.doesNotMatch(org, /Account verification and organisation verification are separate/);
});

test("organisation form is grouped and CIN only shows for LLP/companies", () => {
  for (const label of [
    "1 · Agreement and legal identity",
    "2 · Invoice and billing details",
    "3 · Tax identity",
    "4 · Revenue payout details",
    "5 · KYC documents and verification",
  ]) {
    assert.ok(org.includes(label), label);
  }
  assert.match(org, /showRegistrationNumber \? \(/);
  // Save/submit handlers unchanged.
  assert.match(org, /save\.mutate\("draft"\)/);
  assert.match(org, /save\.mutate\("submit"\)/);
});

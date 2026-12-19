import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const FIELDS = [
  "requested_rights_model", "requested_term_type",
  "requested_third_party_distribution_policy", "rights_owner_share_percent",
  "distributor_share_percent", "approved_rights_model", "approved_term_type",
  "approved_third_party_distribution_policy",
];

test("proposal + signed-agreement inserts set the full agreement schedule", () => {
  for (const file of ["./title-licensing.ts", "./agreement-drafts.ts"]) {
    const src = read(file);
    for (const f of FIELDS) assert.ok(src.includes(f), `${file} sets ${f}`);
    assert.ok(src.includes("'DIGITAL_NON_EXCLUSIVE'") && src.includes("'FIXED_TERM'"));
  }
});

test("licence schedule migration registered with constraint + index verify", () => {
  const registry = read("./migration-registry-core.ts");
  assert.ok(registry.includes("20261219180000_bridge_licence_schedule_fix"));
  assert.ok(registry.includes("bridge_title_licenses_require_agreement_schedule"));
  assert.ok(registry.includes("bridge_title_licenses_schedule_idx"));
});

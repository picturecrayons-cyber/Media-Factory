import test from "node:test";
import assert from "node:assert/strict";
import { reconcileLicensingTitle, languageCovered } from "./licensing-reconciliation.ts";

const now = new Date("2026-12-20T00:00:00Z");
const window = { window_start: "2026-01-01T00:00:00Z", window_end: "2029-01-01T00:00:00Z" };
const title = { id: "t1", name: "Pranayam 1947", language: "Telugu", status: "LICENSING_READY" };
const grant = { id: "g1", title_id: "t1", status: "VALID", languages: ["Telugu"], territories: ["WORLDWIDE"], ...window };
const legal = [{ title_id: "t1", status: "APPROVED", created_at: "2026-12-01" }];
const qc = [{ title_id: "t1", status: "PASSED", created_at: "2026-12-01" }];

test("LICENSING_READY label alone is BLOCKED without evidence", () => {
  const r = reconcileLicensingTitle({ title, rights: [], legal: [], qc: [], packages: [], publications: [], now });
  assert.equal(r.state, "BLOCKED");
  assert.equal(r.reasons.length, 3);
});

test("verified when VALID grant covers language, legal approved, QC passed", () => {
  const r = reconcileLicensingTitle({ title, rights: [grant], legal, qc, packages: [], publications: [], now });
  assert.deepEqual(r, { state: "VERIFIED", reasons: [] });
});

test("Malayalam grant/publication never covers the Telugu title", () => {
  const r = reconcileLicensingTitle({
    title,
    rights: [{ ...grant, languages: ["Malayalam"] }],
    legal, qc, packages: [],
    publications: [{ bridge_title_id: "t1", authorization_status: "AUTHORIZED", languages: ["Malayalam"], ...window }],
    now,
  });
  assert.equal(r.state, "BLOCKED");
  assert.ok(r.reasons.some((x) => x.includes("publication authorization languages")));
});

test("revoked publication does not block; test titles excluded", () => {
  const r = reconcileLicensingTitle({
    title, rights: [grant], legal, qc, packages: [],
    publications: [{ bridge_title_id: "t1", authorization_status: "REVOKED", languages: ["Malayalam"], ...window }],
    now,
  });
  assert.equal(r.state, "VERIFIED");
  const t = reconcileLicensingTitle({ title: { ...title, name: "TEST Bridge ekdknkd" }, rights: [grant], legal, qc, packages: [], publications: [], now });
  assert.equal(t.state, "TEST_EXCLUDED");
});

test("authorized package must tie to the VALID grant with QC/legal refs", () => {
  const bad = reconcileLicensingTitle({
    title, rights: [grant], legal, qc, publications: [], now,
    packages: [{ title_id: "t1", readiness_state: "AUTHORIZED", rights_grant_id: "other", qc_case_id: null, legal_case_id: null }],
  });
  assert.equal(bad.state, "BLOCKED");
  const good = reconcileLicensingTitle({
    title, rights: [grant], legal, qc, publications: [], now,
    packages: [{ title_id: "t1", readiness_state: "AUTHORIZED", rights_grant_id: "g1", qc_case_id: "q1", legal_case_id: "l1" }],
  });
  assert.equal(good.state, "VERIFIED");
});

test("language codes normalize", () => {
  assert.equal(languageCovered("Malayalam", ["ml"]), true);
  assert.equal(languageCovered("Telugu", ["Malayalam"]), false);
});

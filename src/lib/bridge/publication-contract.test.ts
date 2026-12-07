import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rights from "./rights-coverage.ts";
import { loopLicenseInput, producerSharePaise } from "./workflow-policy.ts";

// Execute the real server handler with isolated transport/database dependencies.
// No database or AWS requests are made by this harness.
function harness(
  grants: unknown[],
  allowed = true,
  existing = false,
  gates = {
    ott_preparation_status: "READY",
    packaging_status: "COMPLETE",
    curation_status: "APPROVED",
    delivery_status: "READY",
  },
  licenseAvailable = true,
  commercialTerms = { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "agreement-version-1" },
) {
  const writes: { query: string; values: unknown[] }[] = [];
  const title = {
    id: "title-1",
    slug: "film",
    name: "Film",
    status: "LICENSED",
    language: "Malayalam",
    master_key: "sealed/master",
    poster_key: "sealed/poster",
    owner_user_id: "owner-1",
    owner_organization_id: null,
  };
  const license = {
    id: "license-1",
    rights_grant_id: "grant-1",
    owner_user_id: "owner-1",
    status: "APPROVED",
    effective_at: data.windowStart,
    expires_at: data.windowEnd,
    revenue_share_percent: commercialTerms.rightsOwnerSharePct,
    agreement_version: "agreement-version-1",
    master_status: "EXECUTED",
    schedule_status: "LEGAL_APPROVED",
    schedule_owner_user_id: "owner-1",
    master_owner_user_id: "owner-1",
    current_title_owner_user_id: "owner-1",
    schedule_owner_organization_id: null,
    master_owner_organization_id: null,
    current_title_owner_organization_id: null,
    schedule_rights_holder_share_percent: commercialTerms.rightsOwnerSharePct,
    schedule_loop_share_percent: commercialTerms.distributorSharePct,
    schedule_effective_at: data.windowStart,
    schedule_expires_at: data.windowEnd,
    master_doc_verified: true,
    schedule_doc_verified: true,
    ownership_doc_verified: true,
  };
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("from bridge_title_licenses"))
      return licenseAvailable ? [license] : [];
    if (query.includes("from bridge_titles")) return [title];
    if (query.includes("select evidence from bridge_rights_grants"))
      return [
        { evidence: [{ commercialTerms }] },
      ];
    if (query.includes("from bridge_rights_grants")) return grants;
    if (query.includes("as qc_ok")) return [{ qc_ok: true, legal_ok: true }];
    if (query.includes("from bridge_title_gate_certifications")) return [gates];
    if (query.includes("select id from bridge_titles")) return [title];
    if (query.includes("select id from loop_titles"))
      return existing ? [{ id: "loop-existing" }] : [];
    writes.push({ query, values });
    return [];
  };
  Object.assign(sql, { transaction: async (fn: (tx: typeof sql) => Promise<unknown>) => fn(sql) });
  const modules: Record<string, unknown> = {
    "node:crypto": { randomUUID: () => "generated-id" },
    "@tanstack/react-start": {
      createServerFn: () => {
        const builder = {
          middleware: () => builder,
          validator: () => builder,
          handler: (handler: unknown) => handler,
        };
        return builder;
      },
    },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./rbac": { assertPermission: () => { if (!allowed) throw new Error("Forbidden"); } },
    "./session": { requireVerifiedActor: async () => ({ userId: "operator", emailVerified: true }) },
    "./guards": { assertNotDevUser: () => {} },
    "./audit": { writeAudit: async () => {} },
    "./rights-coverage": rights,
    "@/lib/bridge/loop-lanes": {
      loopStageType: (raw: string | null | undefined) =>
        (raw || "").toLowerCase().includes("series") ? "Series" : "Film",
    },
  };
  const source = readFileSync(new URL("./loop-publication.ts", import.meta.url), "utf8");
  const output = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, (args: unknown) => Promise<unknown>> = {};
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });
  return { authorize: exports.authorizeLoopPublication, writes };
}

const grant = {
  id: "grant-1",
  status: "VALID",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  media: ["OTT", "TVOD"],
  window_start: null,
  window_end: null,
  exclusivity: "NON_EXCLUSIVE",
};
const data = {
  bridgeTitleId: "title-1",
  destination: "CRAYONS_LOOP",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  exploitationModels: ["TVOD"],
  accessTier: "TVOD",
  windowStart: "2026-01-01T00:00:00.000Z",
  windowEnd: "2099-01-01T00:00:00.000Z",
};
const context = { userId: "operator" };

test("new and existing publications emit the status accepted by the Loop catalog", async () => {
  for (const existing of [false, true]) {
    const h = harness([grant], true, existing);
    const result = await h.authorize({ context, data });
    assert.equal((result as { status: string }).status, "AUTHORIZED");
    const publication = h.writes.find((write) =>
      write.query.includes("insert into bridge_loop_publications"),
    );
    assert.ok(publication);
    assert.match(publication.query, /'authorized'/);
    assert.match(publication.query, /authorization_status/);
    const destinationGrant = h.writes.find((write) =>
      write.query.includes("insert into bridge_title_license_destinations"),
    );
    assert.ok(destinationGrant);
    assert.match(destinationGrant.query, /'AUTHORIZED'/);
    assert.ok(publication.values.includes(data.territories));
    assert.ok(publication.values.includes(data.windowEnd));
  }
});


test("publication fails closed without an owner-consented Bridge licence", async () => {
  const h = harness([grant], true, false, undefined, false);
  await assert.rejects(
    h.authorize({ context, data }),
    /No Bridge-approved owner-consented title licence is active/,
  );
  assert.equal(h.writes.length, 0);
});

test("status alignment never bypasses operator, rights or commercial coverage", async () => {
  for (const scenario of [
    { grants: [], allowed: true, data },
    { grants: [{ ...grant, status: "REVOKED" }], allowed: true, data },
    { grants: [{ ...grant, territories: ["US"] }], allowed: true, data },
    { grants: [grant], allowed: false, data },
    { grants: [grant], allowed: true, data: { ...data, accessTier: "SVOD" } },
  ]) {
    const h = harness(scenario.grants, scenario.allowed);
    await assert.rejects(h.authorize({ context, data: scenario.data }));
    assert.equal(h.writes.length, 0);
  }
});


test("publication requires all four release certifications", async () => {
  const incompleteGateSets = [
    { ott_preparation_status: "PENDING", packaging_status: "COMPLETE", curation_status: "APPROVED", delivery_status: "READY" },
    { ott_preparation_status: "READY", packaging_status: "PENDING", curation_status: "APPROVED", delivery_status: "READY" },
    { ott_preparation_status: "READY", packaging_status: "COMPLETE", curation_status: "PENDING", delivery_status: "READY" },
    { ott_preparation_status: "READY", packaging_status: "COMPLETE", curation_status: "APPROVED", delivery_status: "PENDING" },
  ];
  for (const gates of incompleteGateSets) {
    const h = harness([grant], true, false, gates);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});


test("title licence contract accepts title-specific non-exclusive TVOD terms totalling 100%", () => {
  const valid = {
    titleId: "title-002",
    agreementScheduleId: "00000000-0000-4000-8000-000000000001",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    windowStart: "2026-12-08T00:00:00.000Z",
    windowEnd: "2027-12-08T00:00:00.000Z",
    exclusivity: "NON_EXCLUSIVE",
    agreementReference: "agreement-version-1",
    rightsOwnerSharePct: 65,
    distributorSharePct: 35,
  };
  assert.equal(loopLicenseInput.safeParse(valid).success, true);
  const withoutSchedule: Record<string, unknown> = { ...valid };
  delete withoutSchedule["agreementScheduleId"];
  assert.equal(loopLicenseInput.safeParse(withoutSchedule).success, false);
  assert.equal(loopLicenseInput.safeParse({ ...valid, rightsOwnerSharePct: 0, distributorSharePct: 100 }).success, false);
  assert.equal(loopLicenseInput.safeParse({ ...valid, rightsOwnerSharePct: 50, distributorSharePct: 40 }).success, false);
  assert.equal(producerSharePaise(10000, 65), 6500);
  assert.equal(producerSharePaise(10000, 35), 3500);
});

test("Loop publication accepts a non-default split when it matches the owner-accepted agreement", async () => {
  const terms = { rightsOwnerSharePct: 65, distributorSharePct: 35, exploitationModel: "TVOD", agreementVersion: "agreement-version-1" };
  const h = harness([grant], true, false, undefined, true, terms);
  const result = await h.authorize({ context, data });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
});

test("Loop publication rejects mismatched revenue shares, exploitation model or agreement version", async () => {
  const invalidSnapshots = [
    { rightsOwnerSharePct: 0, distributorSharePct: 100, exploitationModel: "TVOD", agreementVersion: "agreement-version-1" },
    { rightsOwnerSharePct: 50, distributorSharePct: 40, exploitationModel: "TVOD", agreementVersion: "agreement-version-1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "FREE", agreementVersion: "agreement-version-1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "wrong-version" },
  ];
  for (const commercialTerms of invalidSnapshots) {
    const h = harness([grant], true, false, undefined, true, commercialTerms);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked|Publication is blocked/);
    assert.equal(h.writes.length, 0);
  }
});

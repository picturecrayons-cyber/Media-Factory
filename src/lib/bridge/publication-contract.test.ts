import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rights from "./rights-coverage.ts";
import { isExactFiveYearTerm, isOriginalLanguageOnly, isStandardDigitalTvodSchedule, producerSharePaise } from "./workflow-policy.ts";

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
  commercialTerms = { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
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
  };
  const license = {
    id: "license-1",
    rights_grant_id: "grant-1",
    owner_user_id: "owner-1",
    status: "APPROVED",
    effective_at: "2026-01-01T00:00:00.000Z",
    expires_at: null,
    owner_accepted_at: "2026-01-01T00:00:00.000Z",
    approved_at: "2026-01-01T00:00:00.000Z",
    approved_by: "legal-reviewer",
    exclusivity: "NON_EXCLUSIVE",
    rights_owner_share_percent: 80,
    distributor_share_percent: 20,
    approved_rights_model: "DIGITAL_NON_EXCLUSIVE",
    approved_term_type: "PERPETUAL",
    approved_third_party_distribution_policy: "BRIDGE_APPROVAL_REQUIRED",
    agreement_document_id: "agreement-1",
    agreement_version: "jananam-digital-nonexclusive-tvod-80-20-v1",
    master_agreement_id: null,
    agreement_schedule_id: null,
  };
  const verifiedAssets = [
    {
      asset_version_id: "asset-master-version", kind: "master", verified_object_key: "sealed/master",
      storage_provider: "OCI", storage_bucket: "primary", storage_verified_at: "2026-01-01T00:00:00.000Z",
      checksum_sha256: "a".repeat(64), byte_size: 100, storage_business_state: "ACTIVE",
      restore_state: "READY", legal_hold: false, commercial_hold: false,
    },
    {
      asset_version_id: "asset-poster-version", kind: "poster", verified_object_key: "sealed/poster",
      storage_provider: "OCI", storage_bucket: "primary", storage_verified_at: "2026-01-01T00:00:00.000Z",
      checksum_sha256: "b".repeat(64), byte_size: 20, storage_business_state: "ACTIVE",
      restore_state: "READY", legal_hold: false, commercial_hold: false,
    },
  ];
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("select id,rights_grant_id,status,effective_at,expires_at"))
      return licenseAvailable ? [license] : [];
    if (query.includes("select id from bridge_qc_cases")) return [{ id: "qc-1" }];
    if (query.includes("select id from bridge_legal_cases")) return [{ id: "legal-1" }];
    if (query.includes("from bridge_assets")) return verifiedAssets;
    if (query.includes("select coalesce(max(package_version),0)+1 as next_version")) return [{ next_version: 1 }];
    if (query.includes("insert into bridge_destination_packages")) { writes.push({ query, values }); return [{ id: "destination-package-1" }]; }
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
    "./workflow-policy": { isStandardDigitalTvodSchedule },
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
  window_start: "2026-01-01T00:00:00.000Z",
  window_end: null,
  term_type: "PERPETUAL",
  exclusivity: "NON_EXCLUSIVE",
};
const data = {
  bridgeTitleId: "title-1",
  destination: "CRAYONS_LOOP",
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
    assert.match(publication.query, /title_license_id/);
    assert.ok(publication.values.includes("license-1"));
    assert.ok(publication.values.includes("grant-1"));
    const destinationPackage = h.writes.find((write) =>
      write.query.includes("insert into bridge_destination_packages"),
    );
    assert.ok(destinationPackage);
    assert.match(destinationPackage.query, /'AUTHORIZED'/);
    assert.ok(destinationPackage.values.some((value) => typeof value === "string" && value.includes("asset-master-version")));
    assert.ok(destinationPackage.values.some((value) => typeof value === "string" && value.includes("asset-poster-version")));
    assert.ok(publication.values.some((value) => Array.isArray(value) && value.length === 1 && value[0] === "WORLDWIDE"));
    assert.ok(publication.values.some((value) => Array.isArray(value) && value.length === 1 && value[0] === "Malayalam"));
    assert.ok(publication.values.includes(null));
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
    { grants: [{ ...grant, languages: ["English"] }], allowed: true, data },
    { grants: [{ ...grant, media: ["OTT"] }], allowed: true, data },
    { grants: [grant], allowed: false, data },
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
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked|Approved title licence and Bridge grant must match/);
    assert.equal(h.writes.length, 0);
  }
});


test("new title-specific TVOD proposals require the exact executed 50:50 five-year original-language schedule", () => {
  const schedule = {
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    media: ["DIGITAL", "CRAYONS_LOOP", "TVOD"],
    exclusivity: "NON_EXCLUSIVE",
    rights_holder_share_percent: 50,
    loop_share_percent: 50,
    effective_at: "2026-12-08T00:00:00.000Z",
    expires_at: "2031-12-08T00:00:00.000Z",
  };
  assert.equal(isStandardDigitalTvodSchedule(schedule, "Malayalam"), true);
  assert.equal(isStandardDigitalTvodSchedule({ ...schedule, rights_holder_share_percent: 80, loop_share_percent: 20 }, "Malayalam"), false);
  assert.equal(isStandardDigitalTvodSchedule({ ...schedule, expires_at: "2030-12-08T00:00:00.000Z" }, "Malayalam"), false);
  assert.equal(isStandardDigitalTvodSchedule({ ...schedule, languages: ["Malayalam", "English"] }, "Malayalam"), false);
  assert.equal(isStandardDigitalTvodSchedule({ ...schedule, media: [...schedule.media, "SVOD"] }, "Malayalam"), false);
  assert.equal(isStandardDigitalTvodSchedule(schedule, "Telugu"), false);
  assert.equal(isExactFiveYearTerm("2026-12-08T00:00:00.000Z", "2031-12-08T00:00:00.000Z"), true);
  assert.equal(isExactFiveYearTerm("2024-02-29T00:00:00.000Z", "2029-02-28T00:00:00.000Z"), true);
  assert.equal(isExactFiveYearTerm("2026-12-08T00:00:00.000Z", "2031-12-07T00:00:00.000Z"), false);
  assert.equal(isOriginalLanguageOnly("Malayalam", ["Malayalam"]), true);
  assert.equal(isOriginalLanguageOnly("Malayalam", ["Malayalam", "English"]), false);
  assert.equal(isOriginalLanguageOnly("Telugu", ["Malayalam"]), false);
  assert.equal(producerSharePaise(10000, 50), 5000);
});

test("Loop publication rejects a wrong revenue split, exploitation model or agreement version", async () => {
  const invalidSnapshots = [
    { rightsOwnerSharePct: 0, distributorSharePct: 100, exploitationModel: "TVOD", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "FREE", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "wrong-version" },
  ];
  for (const commercialTerms of invalidSnapshots) {
    const h = harness([grant], true, false, undefined, true, commercialTerms);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked|Approved title licence and Bridge grant must match the title-specific TVOD commercial terms/);
    assert.equal(h.writes.length, 0);
  }
});

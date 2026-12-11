import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rights from "./rights-coverage.ts";
import * as loopCommercialTerms from "./loop-commercial-terms.ts";
import { loopLicenseInput, ownerAcceptanceMatchesRightsScope, producerSharePaise } from "./workflow-policy.ts";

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
  titleId = "title-1",
  assetVersionRows?: unknown[],
) {
  const writes: { query: string; values: unknown[] }[] = [];
  const title = {
    id: titleId,
    slug: "film",
    name: "Film",
    status: "LICENSED",
    language: "Malayalam",
    synopsis: "A complete synopsis for a publication-ready test fixture.",
    year: 2024,
    runtime_minutes: 106,
    content_type: "Film",
    master_key: "sealed/master",
    poster_key: "sealed/poster",
  };
  const license = {
    id: "license-1",
    rights_grant_id: "grant-1",
    owner_user_id: "owner-1",
    status: "APPROVED",
    effective_at: data.windowStart,
    expires_at: data.windowEnd,
    owner_accepted_at: "2026-01-01T00:00:00.000Z",
    approved_at: "2026-01-01T00:00:00.000Z",
    approved_by: "legal-reviewer",
    exclusivity: "NON_EXCLUSIVE",
    rights_owner_share_percent: Number(commercialTerms?.rightsOwnerSharePct ?? 80),
    distributor_share_percent: Number(commercialTerms?.distributorSharePct ?? 20),
    agreement_version: commercialTerms?.agreementVersion ?? "jananam-digital-nonexclusive-tvod-80-20-v1",
    approved_rights_model: "DIGITAL_NON_EXCLUSIVE",
    approved_term_type: "FIXED_TERM",
    approved_third_party_distribution_policy: "BRIDGE_APPROVAL_REQUIRED",
    agreement_document_id: "agreement-1",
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
  const versionedAssets = [
    {
      asset_version_id: "asset-master-version", title_id: titleId, asset_group: "VIDEO",
      asset_type: "master", version: 1, s3_key: "sealed/master", checksum_sha256: "a".repeat(64),
      byte_size: 100, processing_state: "PASSED", qc_case_id: "qc-master",
      storage_provider: "OCI", storage_bucket: "primary", verified_object_key: "sealed/master",
      storage_verified_at: "2026-01-01T00:00:00.000Z", storage_checksum_sha256: "a".repeat(64),
      storage_byte_size: 100, storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false,
    },
    {
      asset_version_id: "asset-poster-version", title_id: titleId, asset_group: "ARTWORK",
      asset_type: "poster", version: 1, s3_key: "sealed/poster", checksum_sha256: "b".repeat(64),
      byte_size: 20, processing_state: "PASSED", qc_case_id: "qc-poster",
      storage_provider: "OCI", storage_bucket: "primary", verified_object_key: "sealed/poster",
      storage_verified_at: "2026-01-01T00:00:00.000Z", storage_checksum_sha256: "b".repeat(64),
      storage_byte_size: 20, storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false,
    },
  ];
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("from bridge_title_licenses"))
      return licenseAvailable ? [license] : [];
    if (query.includes("bridge_asset_versions")) return assetVersionRows ?? versionedAssets;
    if (query.includes("select id from bridge_qc_cases")) return [{ id: String(values[0]) }];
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
    if (query.includes("as legal_ok")) return [{ legal_ok: true }];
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
    "./loop-commercial-terms": loopCommercialTerms,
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
  window_end: "2099-01-01T00:00:00.000Z",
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


test("Jananam licence contract accepts only non-exclusive 80:20 TVOD terms", () => {
  const valid = {
    titleId: "cb8c141dc72d727a53a4f35d8851e100",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    windowStart: "2026-12-08T00:00:00.000Z",
    windowEnd: "2027-12-08T00:00:00.000Z",
    exclusivity: "NON_EXCLUSIVE",
    agreementReference: "executed-agreement-reference",
    ownershipReference: "verified-ownership-evidence",
    rightsOwnerSharePct: 80,
    distributorSharePct: 20,
    exploitationModel: "TVOD",
    agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
  };
  assert.equal(loopLicenseInput.safeParse(valid).success, true);
  assert.equal(loopLicenseInput.safeParse({ ...valid, rightsOwnerSharePct: 0, distributorSharePct: 100 }).success, false);
  assert.equal(loopLicenseInput.safeParse({ ...valid, rightsOwnerSharePct: 50, distributorSharePct: 50 }).success, false);
  assert.equal(producerSharePaise(10000, 80), 8000);
  assert.equal(producerSharePaise(10000, 20), 2000);
});

test("WORLDWIDE and Malayalam publication dimensions are Jananam-specific", () => {
  const regionalTeluguScope = {
    territories: ["IN"],
    languages: ["Telugu"],
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2027-12-01T00:00:00.000Z",
  };
  const regionalMalayalamScope = {
    ...regionalTeluguScope,
    languages: ["Malayalam"],
  };
  assert.equal(ownerAcceptanceMatchesRightsScope(regionalTeluguScope, Date.now(), "f15e0a5385aaf8365f6ad730de747da0"), true);
  assert.equal(ownerAcceptanceMatchesRightsScope(regionalMalayalamScope, Date.now(), "858f0ec5a11bc9acd2e9c20266541a3a"), true);
  assert.equal(ownerAcceptanceMatchesRightsScope(regionalTeluguScope, Date.now(), "cb8c141dc72d727a53a4f35d8851e100"), false);
});

test("exclusive commercial terms remain title-specific and do not inherit Jananam's non-exclusive rule", () => {
  const valid = {
    titleId: "f15e0a5385aaf8365f6ad730de747da0",
    territories: ["WORLDWIDE"],
    languages: ["Telugu"],
    windowStart: "2026-12-08T00:00:00.000Z",
    windowEnd: "2027-12-08T00:00:00.000Z",
    exclusivity: "NON_EXCLUSIVE",
    agreementReference: "pranayam-executed-agreement",
    ownershipReference: "pranayam-ownership-evidence",
    rightsOwnerSharePct: 80,
    distributorSharePct: 20,
    exploitationModel: "TVOD",
    agreementVersion: "pranayam-base-tv-terms-v1",
  };
  const exclusivePranayam = {
    ...valid,
    titleId: "f15e0a5385aaf8365f6ad730de747da0",
    territories: ["INDIA"],
    languages: ["Telugu"],
    exclusivity: "EXCLUSIVE" as const,
    rightsOwnerSharePct: 70,
    distributorSharePct: 30,
    agreementVersion: "pranayam-exclusive-tvod-agreement-v1",
  };
  const exclusiveMalayalakkara = {
    ...exclusivePranayam,
    titleId: "858f0ec5a11bc9acd2e9c20266541a3a",
    languages: ["Malayalam"],
    agreementVersion: "malayalakkara-exclusive-tvod-agreement-v1",
  };
  assert.equal(loopLicenseInput.safeParse(exclusivePranayam).success, true);
  assert.equal(loopLicenseInput.safeParse(exclusiveMalayalakkara).success, true);
  assert.equal(loopLicenseInput.safeParse({
    ...exclusivePranayam,
    titleId: "cb8c141dc72d727a53a4f35d8851e100",
  }).success, false);
});

test("publication fails closed when immutable asset versions are absent", async () => {
  const h = harness(
    [grant],
    true,
    false,
    undefined,
    true,
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "fixture-v1" },
    "title-without-versions",
    [],
  );
  await assert.rejects(
    h.authorize({ context, data: { ...data, bridgeTitleId: "title-without-versions" } }),
    /current immutable master asset version/,
  );
  assert.equal(h.writes.length, 0);
});

test("a non-Jananam title carries its own commercial split into the authorized package", async () => {
  const terms = {
    rightsOwnerSharePct: 65,
    distributorSharePct: 35,
    exploitationModel: "TVOD",
    agreementVersion: "independent-title-agreement-v1",
  };
  const titleId = "f15e0a5385aaf8365f6ad730de747da0";
  const h = harness([grant], true, false, undefined, true, terms, titleId);
  const result = await h.authorize({ context, data: { ...data, bridgeTitleId: titleId } });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
  const destinationPackage = h.writes.find((write) => write.query.includes("insert into bridge_destination_packages"));
  assert.ok(destinationPackage);
  assert.ok(destinationPackage.values.includes(35));
  const notification = h.writes.find((write) => write.query.includes("insert into bridge_notifications"));
  assert.ok(notification);
  assert.ok(notification.values.some((value) =>
    typeof value === "string" && value.includes("65% rights-holder share / 35% Loop commission"),
  ));
});

test("Loop publication rejects a wrong revenue split, exploitation model or agreement version", async () => {
  const invalidSnapshots = [
    { rightsOwnerSharePct: 0, distributorSharePct: 100, exploitationModel: "TVOD", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 50, distributorSharePct: 50, exploitationModel: "TVOD", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "FREE", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "wrong-version" },
  ];
  for (const commercialTerms of invalidSnapshots) {
    const jananamId = "cb8c141dc72d727a53a4f35d8851e100";
    const h = harness([grant], true, false, undefined, true, commercialTerms, jananamId);
    await assert.rejects(h.authorize({ context, data: { ...data, bridgeTitleId: jananamId } }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});

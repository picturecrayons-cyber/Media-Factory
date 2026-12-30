import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rights from "./rights-coverage.ts";
import { loopLicenseInput, producerSharePaise } from "./workflow-policy.ts";
import * as publishGates from "./publish-gates.ts";
import * as releaseGates from "./release-gates.ts";
import * as assetProvenance from "./asset-provenance.ts";
import * as testTitle from "./test-title.ts";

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
  assetRows?: unknown[],
) {
  const writes: { query: string; values: unknown[] }[] = [];
  const title = {
    id: "title-1",
    slug: "film",
    name: "Film",
    status: "LICENSED",
    language: "Malayalam",
    master_key: "titles/t1/master.mp4.verified/asset-master-version",
    poster_key: "titles/t1/poster.jpg.verified/asset-poster-version",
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
    rights_owner_share_percent: commercialTerms.rightsOwnerSharePct,
    distributor_share_percent: commercialTerms.distributorSharePct,
    approved_rights_model: "DIGITAL_NON_EXCLUSIVE",
    approved_term_type: "FIXED_TERM",
    approved_third_party_distribution_policy: "BRIDGE_APPROVAL_REQUIRED",
    agreement_document_id: "agreement-1",
  };
  const verifiedAssets = [
    {
      asset_version_id: "asset-master-version", kind: "master", verified_object_key: "titles/t1/master.mp4.verified/asset-master-version",
      storage_provider: "OCI", storage_bucket: "primary", storage_verified_at: "2026-01-01T00:00:00.000Z",
      checksum_sha256: "a".repeat(64), byte_size: 100, storage_business_state: "ACTIVE",
      restore_state: "READY", legal_hold: false, commercial_hold: false,
    },
    {
      asset_version_id: "asset-poster-version", kind: "poster", verified_object_key: "titles/t1/poster.jpg.verified/asset-poster-version",
      storage_provider: "OCI", storage_bucket: "primary", storage_verified_at: "2026-01-01T00:00:00.000Z",
      checksum_sha256: "b".repeat(64), byte_size: 20, storage_business_state: "ACTIVE",
      restore_state: "READY", legal_hold: false, commercial_hold: false,
    },
  ];
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("from bridge_loop_publications p"))
      return [{
        title_name: "Film", language: "Malayalam", owner_user_id: "owner-1",
        loop_title_id: "loop-1", authorization_status: "authorized",
        territories: ["WORLDWIDE"], languages: ["Malayalam"], exploitation_models: ["TVOD"],
        window_start: data.windowStart, window_end: data.windowEnd,
        rights_grant_id: "grant-1", title_license_id: "license-1",
        loop_status: "approved", listed: true, published: true, access_tier: "TVOD",
        grant_status: "VALID", grant_media: ["DIGITAL", "CRAYONS_LOOP", "TVOD"],
        grant_evidence: [{ commercialTerms }],
        grant_window_start: data.windowStart, grant_window_end: data.windowEnd,
        license_status: "APPROVED", owner_accepted_at: "2026-01-01T00:00:00.000Z",
        rights_owner_share_percent: commercialTerms.rightsOwnerSharePct, distributor_share_percent: commercialTerms.distributorSharePct,
      }];
    if (query.includes("from bridge_title_licenses"))
      return licenseAvailable ? [license] : [];
    if (query.includes("select id from bridge_qc_cases")) return [{ id: "qc-1" }];
    if (query.includes("select id from bridge_legal_cases")) return [{ id: "legal-1" }];
    if (query.includes("from bridge_assets")) return assetRows ?? verifiedAssets;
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
    "./test-title": testTitle,
    "./guards": { assertNotDevUser: () => {} },
    "./audit": { writeAudit: async () => {} },
    "./rights-coverage": rights,
    "./publish-gates": publishGates,
    "./release-gates": releaseGates,
    "./asset-provenance": assetProvenance,
    "./oci-object-storage.server": {
      verifyObject: async (key: string) => ({
        byteSize: key.includes("master") ? 100 : 20,
        etag: "test-etag",
        contentType: null,
      }),
    },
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
  return { authorize: exports.authorizeLoopPublication, includeInPlan: exports.includePublishedTitleInPlan, writes };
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
  };
  assert.equal(loopLicenseInput.safeParse(valid).success, true);
  assert.equal(loopLicenseInput.safeParse({ ...valid, rightsOwnerSharePct: 0, distributorSharePct: 100 }).success, false);
  assert.equal(loopLicenseInput.safeParse({ ...valid, rightsOwnerSharePct: 50, distributorSharePct: 50 }).success, false);
  assert.equal(producerSharePaise(10000, 80), 8000);
  assert.equal(producerSharePaise(10000, 20), 2000);
});

test("Loop publication rejects a wrong revenue split, exploitation model or agreement version", async () => {
  const invalidSnapshots = [
    { rightsOwnerSharePct: 0, distributorSharePct: 100, exploitationModel: "TVOD", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 50, distributorSharePct: 50, exploitationModel: "TVOD", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "FREE", agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
    { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", agreementVersion: "wrong-version" },
  ];
  for (const commercialTerms of invalidSnapshots) {
    const h = harness([grant], true, false, undefined, true, commercialTerms);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});

test("sealed owner-upload assets without DIT provenance publish after live OCI verification", async () => {
  const sealedAssets = [
    {
      asset_version_id: "asset-master-version", kind: "master", s3_key: "titles/t1/master.mp4.verified/asset-master-version",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 100,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false,
    },
    {
      asset_version_id: "asset-poster-version", kind: "poster", s3_key: "titles/t1/poster.jpg.verified/asset-poster-version",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 20,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false,
    },
  ];
  const h = harness([grant], true, false, undefined, true, undefined, sealedAssets);
  const result = await h.authorize({ context, data });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
});

test("sealed-pointer source-key rows publish (Jananam shape) and duplicates do not shadow", async () => {
  // Title pointers are sealed copies; asset rows keep the source s3_key.
  // A pending duplicate row first must not shadow the publishable master,
  // and a STREAMING business state is still an in-service object.
  const assets = [
    {
      asset_version_id: "asset-master-version", kind: "master", s3_key: "titles/t1/master.mp4",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: null,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
    {
      asset_version_id: "asset-master-version", kind: "master", s3_key: "titles/t1/master.mp4",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 100,
      storage_business_state: "STREAMING", restore_state: "AVAILABLE",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
    {
      asset_version_id: "asset-poster-version", kind: "poster", s3_key: "titles/t1/poster.jpg",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 20,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
  ];
  const h = harness([grant], true, false, undefined, true, undefined, assets);
  const result = await h.authorize({ context, data });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
});

test("publish fills Loop catalogue trailer, backdrop and ₹99 rent", async () => {
  const mb = 1024 * 1024;
  const assets = [
    {
      asset_version_id: "asset-master-version", kind: "master", s3_key: "titles/t1/master.mp4",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 100,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
    {
      asset_version_id: "asset-poster-version", kind: "poster", s3_key: "titles/t1/poster.jpg",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 20,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
    {
      // Trailer upload stored as a screener asset (Jananam shape).
      asset_version_id: "asset-trailer-version", kind: "screener",
      s3_key: "uploads/1793-TRAILER_FILM.mp4",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 170 * mb,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
    {
      // Private buyer screener must never become the public trailer.
      asset_version_id: "asset-screener-version", kind: "screener",
      s3_key: "uploads/private-screener.mp4",
      verified_object_key: null, storage_provider: null, storage_bucket: null,
      storage_verified_at: null, checksum_sha256: null, byte_size: 170 * mb,
      storage_business_state: "ACTIVE", restore_state: "READY",
      legal_hold: false, commercial_hold: false, archived_at: null,
    },
  ];
  const h = harness([grant], true, false, undefined, true, undefined, assets);
  const result = await h.authorize({ context, data });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
  const loopTitle = h.writes.find((write) => write.query.includes("insert into loop_titles"));
  assert.ok(loopTitle);
  assert.match(loopTitle.query, /trailer_path/);
  assert.match(loopTitle.query, /tvod_rental_price/);
  assert.ok(loopTitle.values.includes("uploads/1793-TRAILER_FILM.mp4"));
  assert.ok(!loopTitle.values.includes("uploads/private-screener.mp4"));
  assert.ok(loopTitle.values.includes(99));
});

test("TVOD+SVOD publication is rejected: Include in plan is removed", async () => {
  const hybridGrant = { ...grant, media: ["DIGITAL", "CRAYONS_LOOP", "TVOD", "SVOD"] };
  const hybridTerms = { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", exploitationModels: ["TVOD", "SVOD"], agreementVersion: "loop-tvod-svod-plan-addendum-v1" };
  const h = harness([hybridGrant], true, false, undefined, true, hybridTerms);
  await assert.rejects(
    h.authorize({ context, data: { ...data, exploitationModels: ["TVOD", "SVOD"] } }),
    /TVOD only/,
  );
  assert.equal(h.writes.length, 0);
});

test("legacy SVOD metadata publishes TVOD-only at ₹99, not included with plan", async () => {
  // A grant/terms recorded under the old plan addendum still cover TVOD;
  // signed data is preserved, but output is TVOD-only.
  const legacyGrant = { ...grant, media: ["DIGITAL", "CRAYONS_LOOP", "TVOD", "SVOD"] };
  const legacyTerms = { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD", exploitationModels: ["TVOD", "SVOD"], agreementVersion: "loop-tvod-svod-plan-addendum-v1" };
  const h = harness([legacyGrant], true, false, undefined, true, legacyTerms);
  const result = await h.authorize({ context, data });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
  const loopTitle = h.writes.find((w) => w.query.includes("insert into loop_titles"));
  assert.ok(loopTitle);
  assert.ok(loopTitle.values.includes(99));
  assert.ok(loopTitle.values.some((v) => typeof v === "string" && v.includes('"included_with_plan":false')));
  assert.ok(!loopTitle.values.some((v) => typeof v === "string" && v.includes('"included_with_plan":true')));
  const publication = h.writes.find((w) => w.query.includes("insert into bridge_loop_publications"));
  assert.ok(publication?.values.some((v) => Array.isArray(v) && v.join(",") === "TVOD"));
  assert.ok(!publication?.values.some((v) => Array.isArray(v) && v.includes("SVOD")));
});

test("include in plan server action is disabled and writes nothing", async () => {
  const h = harness([grant]);
  await assert.rejects(
    h.includeInPlan({ context, data: { bridgeTitleId: "title-1", ownerApprovalConfirmed: true } }),
    /Include in plan is removed/,
  );
  assert.equal(h.writes.length, 0);
});

test("future title-specific TVOD split is carried into the Loop destination package", async () => {
  const terms = {
    rightsOwnerSharePct: 70,
    distributorSharePct: 30,
    exploitationModel: "TVOD",
    agreementVersion: "bridge-loop-digital-tvod-v1",
  };
  const h = harness([grant], true, false, undefined, true, terms);
  const result = await h.authorize({ context, data });
  assert.equal((result as { status: string }).status, "AUTHORIZED");
  const destinationPackage = h.writes.find((write) => write.query.includes("insert into bridge_destination_packages"));
  assert.ok(destinationPackage);
  assert.ok(destinationPackage.values.includes(30));
});

test("new title-specific licence input requires explicit shares that total 100 percent", () => {
  const valid = loopLicenseInput.safeParse({
    titleId: "future-title-123",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    windowStart: "2027-01-01T00:00:00.000Z",
    windowEnd: "2030-01-01T00:00:00.000Z",
    exclusivity: "NON_EXCLUSIVE",
    rightsOwnerSharePct: 70,
    distributorSharePct: 30,
  });
  const invalid = loopLicenseInput.safeParse({
    titleId: "future-title-123",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    windowStart: "2027-01-01T00:00:00.000Z",
    windowEnd: "2030-01-01T00:00:00.000Z",
    exclusivity: "NON_EXCLUSIVE",
    rightsOwnerSharePct: 70,
    distributorSharePct: 20,
  });
  assert.equal(valid.success, true);
  assert.equal(invalid.success, false);
});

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
  commercialTerms: {
    rightsOwnerSharePct?: number;
    distributorSharePct?: number;
    feePaise?: number;
    exploitationModel?: string;
    agreementVersion?: string;
  } = { rightsOwnerSharePct: 65, distributorSharePct: 35, exploitationModel: "TVOD", agreementVersion: "title-specific-agreement-v2" },
  titleStatus = "LICENSED",
  existingPublication: { authorization_status: string; revoked_at: string | null } | null = null,
) {
  const writes: { query: string; values: unknown[] }[] = [];
  const title = {
    id: "title-1",
    slug: "film",
    name: "Film",
    status: titleStatus,
    language: "Malayalam",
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
    revenue_share_percent: commercialTerms?.rightsOwnerSharePct ?? 65,
    agreement_version: commercialTerms?.agreementVersion ?? "title-specific-agreement-v2",
    scope: "DIGITAL_DISTRIBUTION",
    exclusivity: "NON_EXCLUSIVE",
  };
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("from bridge_title_licenses"))
      return licenseAvailable ? [license] : [];
    if (query.includes("select id,status from bridge_titles")) return [title];
    if (query.includes("from bridge_loop_publications"))
      return existingPublication ? [existingPublication] : [];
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

test("Loop publication accepts title-specific TVOD terms without a universal revenue split", async () => {
  for (const commercialTerms of [
    { rightsOwnerSharePct: 65, distributorSharePct: 35, exploitationModel: "TVOD", agreementVersion: "agreement-a" },
    { rightsOwnerSharePct: 50, distributorSharePct: 50, exploitationModel: "TVOD", agreementVersion: "agreement-b" },
  ]) {
    const h = harness([grant], true, false, undefined, true, commercialTerms);
    const result = await h.authorize({ context, data });
    assert.equal((result as { status: string }).status, "AUTHORIZED");
  }
});

test("Loop publication rejects malformed title-specific commercial terms", async () => {
  const invalidSnapshots = [
    { rightsOwnerSharePct: 65, distributorSharePct: 30, exploitationModel: "TVOD", agreementVersion: "agreement-a" },
    { rightsOwnerSharePct: 65, exploitationModel: "TVOD", agreementVersion: "agreement-a" },
    { rightsOwnerSharePct: 65, distributorSharePct: 35, exploitationModel: "FREE", agreementVersion: "agreement-a" },
    { rightsOwnerSharePct: 65, distributorSharePct: 35, exploitationModel: "TVOD", agreementVersion: " " },
  ];
  for (const commercialTerms of invalidSnapshots) {
    const h = harness([grant], true, false, undefined, true, commercialTerms);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});

test("DRAFT titles cannot pass Loop publication authorization", async () => {
  const h = harness([grant], true, false, undefined, true, undefined, "DRAFT");
  await assert.rejects(h.authorize({ context, data }), /Draft titles cannot be authorized for Loop/);
  assert.equal(h.writes.length, 0);
});

test("revoked publication authorization cannot be silently restored", async () => {
  const h = harness(
    [grant], true, false, undefined, true, undefined, "LICENSED",
    { authorization_status: "revoked", revoked_at: "2026-12-01T00:00:00.000Z" },
  );
  await assert.rejects(h.authorize({ context, data }), /Revoked publication authorization is immutable/);
  assert.equal(h.writes.length, 0);
});


test("buyer catalogue applies its page limit after eligibility filtering", () => {
  const candidates = Array.from({ length: 201 }, (_, index) => ({ id: `candidate-${index}` }));
  const eligible = new Set(["candidate-200"]);
  assert.deepEqual(rights.filterEligibleBuyerTitles(candidates, eligible), [{ id: "candidate-200" }]);
});

test("readiness prioritizes the exact active-license grant among multiple covering grants", () => {
  const otherGrant = { ...grant, id: "grant-2" };
  const prioritized = rights.prioritizeLicensedRightsGrant([otherGrant, grant], "grant-1");
  const covering = rights.findCoveringRightsGrant(prioritized, {
    destination: "CRAYONS_LOOP",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    exploitationModels: ["TVOD"],
    windowStart: data.windowStart,
    windowEnd: data.windowEnd,
  });
  assert.equal(covering?.id, "grant-1");
});
